"""Import local .osz archives on explicit request."""
import asyncio
import json
from pathlib import Path
import re
import shutil
import stat
import tempfile
import zipfile

from . import library, mv_index, paths, lazer
from .paths import downloads

LIMIT = 2 * 1024**3
ASSETS = library.AUDIO | library.IMAGE | mv_index.VIDEO | {
    '.osu', '.osb', '.727', '.ini', '.txt', '.apng', '.tga'}
STABILITY_DELAY = 1


def stamp(path):
    info = path.lstat()
    if (stat.S_ISREG(info.st_mode) and info.st_size and
            not getattr(info, 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT):
        return info.st_size, info.st_mtime_ns, info.st_dev, info.st_ino


def snapshot(folder):
    files = {}
    for path in folder.iterdir():
        if path.suffix.lower() == '.osz':
            try:
                if value := stamp(path):
                    files[path] = value
            except FileNotFoundError:
                pass
    return files


def safe_parts(name):
    parts = name.replace('\\', '/').split('/')
    for part in parts:
        if (not part or part.endswith((' ', '.')) or re.search(r'[<>:"|?*\x00-\x1f]', part)
                or re.fullmatch(r'CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|(?:COM|LPT)[0-9¹²³]',
                                part.split('.')[0].rstrip(), re.I)):
            raise ValueError('不安全的文件名')
    return parts


def installed_ids():
    data = json.loads(library.INDEX.read_text('utf8').removeprefix('window.osuLibrary='))
    known = {str(s['setId']) for s in data['songs'] if s.get('setId') and
             (library.ROOT / s['folder']).is_dir()}
    for folder in library.ROOT.iterdir():
        match = re.match(r'^([1-9]\d*)(?: |$)', folder.name)
        if match and folder.is_dir():
            known.add(match[1])
    return known


def install(package, known):
    root = library.ROOT
    name = re.sub(r' \(\d+\)$', '', package.stem).rstrip(' .')
    safe_parts(name)
    if name.startswith('.osu-import-'):
        raise ValueError('文件名与临时目录冲突')
    prefix = re.match(r'^([1-9]\d*)(?: |$)', name)
    if (root / name).exists() or (prefix and prefix[1] in known):
        return None
    initial = stamp(package)
    if not initial or initial[0] > LIMIT:
        raise ValueError('无效文件或压缩包超过 2 GiB')
    with zipfile.ZipFile(package) as archive, tempfile.TemporaryDirectory(
            dir=root, prefix='.osu-import-') as temp:
        entries = archive.infolist()
        if len(entries) > 30000 or sum(e.file_size for e in entries) > LIMIT:
            raise ValueError('文件过多或解压后超过 2 GiB')
        stage = Path(temp) / 'content'
        stage.mkdir()
        for entry in entries:
            if entry.is_dir():
                continue
            path = stage.joinpath(*safe_parts(entry.orig_filename))
            if stat.S_ISLNK(entry.external_attr >> 16) or entry.flag_bits & 1:
                raise ValueError('不支持链接或加密文件')
            if path.suffix.lower() not in ASSETS:
                continue
            if path.suffix.lower() in ('.osu', '.osb') and entry.file_size > 64*1024**2:
                raise ValueError('谱面或故事板过大')
            path.parent.mkdir(parents=True, exist_ok=True)
            with archive.open(entry) as source, path.open('xb') as dest:
                shutil.copyfileobj(source, dest, 256*1024)
        maps = list(stage.glob('*.osu'))
        if not maps:
            nested = list(stage.glob('*/*.osu'))
            if nested and len({p.parent for p in nested}) == 1:
                stage, maps = nested[0].parent, nested
        for path in maps:
            data = library.parse(path)
            if library.asset(stage, data.get('AudioFilename',''), library.AUDIO):
                break
        else:
            raise ValueError('未找到有效谱面和对应主音频')
        number = data.get('BeatmapSetID','')
        if not re.fullmatch(r'[1-9]\d{0,9}', number):
            number = prefix[1] if prefix else ''
        if number and number in known:
            return None
        if number and not prefix:
            name = number + ' ' + name
        if (root / name).exists():
            return None
        if stamp(package) != initial:
            raise ValueError('文件仍在变化')
        stage.rename(root / name)
        if number:
            known.add(number)
    return name


class Importer:
    def __init__(self):
        self.folder = downloads()
        self.task = None
        self.status = ''
        self.log = []
        self.revision = 0
        self.source = lazer.locate()
        self.dirty = library.CACHE / 'import-pending'

    @property
    def busy(self):
        return self.task is not None and not self.task.done()

    def command(self, action):
        if action in ('scan', 'scan-keep') and not self.busy:
            self.log = []
            self.status = '正在检测下载目录…'
            self.task = asyncio.create_task(self.run(keep=action == 'scan-keep'))
        elif action == 'rebuild' and not self.busy:
            self.log = []
            self.status = '正在扫描谱面目录…'
            self.task = asyncio.create_task(self.rebuild())
        elif action in ('songs', 'lazer', 'downloads') and not self.busy:
            self.status = '请选择文件夹…'
            self.log = []
            self.task = asyncio.create_task(self.change_folder(action))
        return dict(folder=str(self.folder), songs=str(library.ROOT or ''), busy=self.busy, status=self.status,
                    log=self.log, revision=self.revision, lazer=str(self.source or ''))

    async def change_folder(self, kind):
        old = library.ROOT
        try:
            initial = {'songs': old, 'downloads': self.folder, 'lazer': self.source or lazer.detect()}
            selected = await asyncio.to_thread(paths.choose, kind, initial[kind])
            if not selected:
                self.status = '已取消，目录未更改'
                return
            if kind == 'downloads':
                paths.save(old, selected)
                self.folder = selected
                self.status = '下载目录已更新'
                return
            if kind == 'lazer' and not lazer.available(selected):
                self.status = '请选择同时包含 client.realm 和 files 的 lazer 谱面目录'
                return
            if kind == 'songs' and (lazer.available(selected) or lazer.available(selected.parent)):
                self.status = '请选择 stable 的 Songs 目录'
                return
            stable = selected if kind == 'songs' else old
            source = selected if kind == 'lazer' else lazer.locate()
            saved = paths.read()
            paths.save(stable, self.folder, source)
            result = None
            try:
                library.set_root(stable)
                result = await self.rebuild(source=source)
            finally:
                if result is None:
                    library.set_root(old)
                    paths.save(old, self.folder, saved.get('lazer'))
        except Exception:
            self.status = '切换目录失败，请检查文件夹权限及 Python 的 tkinter 组件'

    def progress(self, i, total):
        self.status = f'更新曲库 {i} / {total}' if i < total else '正在整理版本和时长…'

    async def rebuild(self, prefix='', source=...):
        self.status = '正在扫描谱面目录…'
        if source is ... and (not library.ROOT or not library.ROOT.is_dir()):
            library.set_root(paths.songs())
        try:
            result = await asyncio.to_thread(library.scan, self.progress, source=source)
        except lazer.LazerError as exc:
            self.status = prefix + str(exc) + '，保留原曲库'
            return
        except Exception:
            self.status = prefix + '更新曲库失败，请检查谱面目录和写入权限后重新扫描'
            return
        self.revision += 1
        self.source = lazer.locate()
        self.status = prefix + '曲库已更新'
        if result.get('scanWarning'):
            self.log.append(result['scanWarning'])
        if result.get('lazerSkipped'):
            self.log.append(f"跳过 {result['lazerSkipped']} 个缺少谱面文件的 lazer 谱面集")
        try:
            self.dirty.unlink(missing_ok=True)
        except OSError:
            self.log.append('无法清除待更新标记，请检查缓存目录权限')
        return result

    def remove_sources(self, packages, result):
        indexed = {s['folder'] for s in result['songs']}
        removed = 0
        for path, initial, name in packages:
            try:
                if name not in indexed:
                    self.log.append(f'{path.name} · 曲库未收录，已保留源文件')
                elif stamp(path) != initial:
                    self.log.append(f'{path.name} · 源文件已变化，未删除')
                else:
                    path.unlink()
                    removed += 1
            except FileNotFoundError:
                self.log.append(f'{path.name} · 源文件已移走')
            except OSError:
                self.log.append(f'{path.name} · 无法删除源文件，请检查占用或权限')
        return removed

    async def run(self, keep=False):
        if not library.ROOT or not library.ROOT.is_dir():
            self.status = '导入 .osz 需要 stable 谱面目录。已在 lazer 安装的谱面请使用「重新扫描曲库」。'
            return
        added = skipped = failed = 0
        packages = []
        try:
            files = await asyncio.to_thread(snapshot, self.folder)
            if files:
                await asyncio.sleep(STABILITY_DELAY)
                known = await asyncio.to_thread(installed_ids)
                for i, (path, initial) in enumerate(files.items(), 1):
                    self.status = f'检查谱面包 {i} / {len(files)} · {path.name}'
                    try:
                        if stamp(path) != initial:
                            raise ValueError('文件仍在变化，请稍后重试')
                        name = await asyncio.to_thread(install, path, known)
                    except ValueError as exc:
                        failed += 1
                        self.log.append(f'{path.name} · {exc}')
                    except Exception:
                        failed += 1
                        self.log.append(path.name + ' · 文件损坏、未下载完成或无法写入')
                    else:
                        if name:
                            added += 1
                            if not keep:
                                packages.append((path, initial, name))
                            self.dirty.touch()
                            self.log.append('已导入 · ' + name)
                        else:
                            skipped += 1
            summary = f'新增 {added} · 已安装 {skipped} · 失败 {failed}' if files else '没有找到 .osz 文件'
        except Exception:
            summary = '检测失败，请检查下载目录、谱面目录和写入权限'
        if added or self.dirty.exists():
            result = await self.rebuild(summary + ' · ')
            if packages and result is not None:
                removed = await asyncio.to_thread(self.remove_sources, packages, result)
                self.status += f' · 已删除源包 {removed}/{len(packages)}'
            elif added:
                self.status += ' · 已保留源包'
        else:
            self.status = summary
