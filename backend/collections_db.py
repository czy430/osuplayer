"""Read osu!stable collections without changing the game or the player's library."""
import hashlib
import json
import re
import struct
import subprocess
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from pathlib import Path

from . import library, paths


def read_collections(path):
    limit = 32 * 1024 * 1024
    with path.open('rb') as file:
        raw = file.read(limit + 1)
    if len(raw) > limit:
        raise ValueError
    stream = BytesIO(raw)

    def number():
        return struct.unpack('<I', stream.read(4))[0]

    def string():
        marker = stream.read(1)
        if marker == b'\x00':
            return ''
        if marker != b'\x0b':
            raise ValueError
        size = 0
        for shift in range(0, 35, 7):
            byte = stream.read(1)
            if not byte:
                raise ValueError
            size |= (byte[0] & 127) << shift
            if byte[0] < 128:
                if size > len(raw) - stream.tell():
                    raise ValueError
                return stream.read(size).decode('utf8')
        raise ValueError

    version, count = number(), number()
    if not 20000000 <= version <= 29999999 or count > 10000:
        raise ValueError
    groups = []
    total = 0
    for _ in range(count):
        name, n = string().strip(), number()
        total += n
        if total > 1000000:
            raise ValueError
        hashes = []
        for _ in range(n):
            key = string().lower()
            if key and not re.fullmatch('[0-9a-f]{32}', key):
                raise ValueError
            hashes.append(key)
        groups.append((name or '未命名收藏夹', hashes))
    if stream.read(1):
        raise ValueError
    return groups


def find_database(root):
    local = root.parent / 'collection.db'
    if local.is_file():
        return local
    for directory in paths.installations():
        candidate = directory / 'collection.db'
        if candidate.is_file() and paths.beatmaps(directory).resolve() == root.resolve():
            return candidate
    return None


def describe_chart(chart, head, audio):
    def field(name):
        match = re.search(rb'(?im)^[ \t]*' + name + rb'[ \t]*:([^\r\n]*)', head)
        return match[1].decode('utf8', 'replace').strip() if match else ''

    if audio.lower() == 'virtual':
        reason = 'samples' if re.search(rb'(?im)^\s*(?:Sample|5)\s*,', head) else 'virtual'
    elif not audio:
        reason = 'noAudio'
    elif ':' in audio or audio.startswith('/') or '..' in audio.split('/'):
        reason = 'path'
    elif not (chart.parent / audio).is_file():
        reason = 'missingAudio'
    elif Path(audio).suffix.lower() not in library.AUDIO | {'.727'}:
        reason = 'format'
    else:
        reason = 'unindexed'
    return dict(reason=reason, title=field(b'TitleUnicode') or field(b'Title') or chart.stem,
                difficulty=field(b'Version'), audio=audio)


def index_folder(folder, owners):
    # MD5 here is the game's per-difficulty identifier, computed over original bytes.
    result, issues = {}, {}
    for chart in sorted(folder.glob('*.osu')):
        try:
            if chart.is_symlink() or not chart.is_file():
                continue
            raw = chart.read_bytes()
            head = raw.split(b'[HitObjects]', 1)[0]
            field = re.search(rb'(?im)^[ \t]*AudioFilename[ \t]*:(.*)$', head)
            audio = field[1].decode('utf8', 'replace').strip().strip('"').replace('\\', '/') if field else ''
            key = hashlib.md5(raw, usedforsecurity=False).hexdigest()
            song = library.song_id(str(folder / audio))
            if song in owners:
                result[key] = owners[song]
            else:
                issues[key] = describe_chart(chart, head, audio)
        except (OSError, ValueError):
            continue
    return result, issues


def mapping(root):
    # The index revision changes on rescan and on switching Songs directories.
    index = library.INDEX
    stamp = index.stat().st_mtime_ns
    cache = library.CACHE / 'collection-map.json'
    try:
        data = json.loads(cache.read_text('utf8'))
        if (data['root'] == str(root) and data['stamp'] == stamp
                and isinstance(data['map'], dict) and isinstance(data['issues'], dict)):
            return data['map'], data['issues']
    except (OSError, ValueError, KeyError, TypeError):
        pass
    rows = json.loads(index.read_text('utf8').removeprefix('window.osuLibrary='))['songs']
    owners = {s['id']: s.get('versionOf', s['id']) for s in rows}
    # Sets with no playable audio never appear in library.js but may be in collection.db.
    base = root.resolve()
    folders = sorted(f for f in root.iterdir() if not f.name.startswith('.osu-import-')
                     and f.is_dir() and f.resolve().is_relative_to(base))
    matches, issues = {}, {}
    with ThreadPoolExecutor(6) as pool:
        for group, problems in pool.map(lambda folder: index_folder(folder, owners), folders):
            issues.update(problems)
            for key, song in group.items():
                matches.setdefault(key, song)
    if stamp != index.stat().st_mtime_ns or root != library.ROOT:
        raise OSError
    try:
        tmp = cache.with_suffix('.tmp')
        tmp.write_text(json.dumps(dict(root=str(root), stamp=stamp, map=matches, issues=issues)), 'utf8')
        tmp.replace(cache)
    except OSError:
        pass
    return matches, issues


def preview(manual=False):
    root = library.ROOT
    if not root:
        return dict(error='请先在设置中选择谱面目录。')
    try:
        file = paths.choose('collection', root.parent) if manual else find_database(root)
        if not file:
            return dict(error='已取消选择。' if manual else '未找到 collection.db，请手动选择文件。')
        groups = read_collections(file)
    except (ValueError, struct.error):
        return dict(error='文件格式无效或数据不完整，请选择 osu!stable 的 collection.db。')
    except (OSError, subprocess.SubprocessError):
        return dict(error='无法读取收藏夹，请检查文件权限或退出 osu! 后重试。')
    try:
        lookup, issues = mapping(root) if any(keys for _, keys in groups) else ({}, {})
    except (OSError, ValueError, KeyError):
        return dict(error='无法匹配当前曲库，请在设置中重新扫描后重试。')
    result = []
    for name, keys in groups:
        details = [dict(position=i, md5=k, **issues.get(k, {'reason': 'notFound' if k else 'empty'}))
                   for i, k in enumerate(keys, 1) if k not in lookup]
        result.append(dict(name=name, ids=list(dict.fromkeys(lookup[k] for k in keys if k in lookup)),
                           total=len(keys), details=details))
    return dict(groups=result)
