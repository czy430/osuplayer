"""Discover osu!stable and persist the player's directory selections."""
import json
import os
from pathlib import Path
import re
import subprocess
import sys

BASE = (Path(sys.executable) if getattr(sys, 'frozen', False) else Path(__file__)).resolve().parents[1]
ARCHIVE = None if getattr(sys, 'frozen', False) else getattr(__loader__, 'archive', None)
if ARCHIVE:
    BASE = Path(ARCHIVE).resolve().parent
CONFIG = BASE / '.cache' / 'paths.json'


def read():
    try:
        data = json.loads(CONFIG.read_text('utf8'))
        return {k: Path(v) for k, v in data.items()
                if k in ('songs', 'downloads', 'lazer') and isinstance(v, str) and Path(v).is_absolute()}
    except (OSError, ValueError, AttributeError):
        return {}


def save(root, folder, lazer=...):
    if lazer is ...:
        lazer = read().get('lazer')
    data = {'downloads': str(folder)}
    if root:
        data['songs'] = str(root)
    if lazer:
        data['lazer'] = str(lazer)
    CONFIG.parent.mkdir(exist_ok=True, parents=True)
    tmp = CONFIG.with_suffix('.tmp')
    tmp.write_text(json.dumps(data, ensure_ascii=False), 'utf8')
    tmp.replace(CONFIG)


def downloads():
    saved = read().get('downloads')
    if saved:
        return saved
    if os.environ.get('OSU_DOWNLOADS'):
        return Path(os.environ['OSU_DOWNLOADS']).resolve()
    if os.name == 'nt':
        import winreg
        try:
            key = r'Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders'
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, key) as handle:
                value, _ = winreg.QueryValueEx(handle, '{374DE290-123F-4565-9164-39C4925E467B}')
                return Path(os.path.expandvars(value))
        except OSError:
            pass
    return Path.home() / 'Downloads'


def installations():
    if os.name == 'nt':
        import winreg
        for key in ('osustable.File.osz', 'osustable.Uri.osu', 'osu!.osz', 'osu.File.osz', 'osu'):
            try:
                command = winreg.QueryValue(winreg.HKEY_CLASSES_ROOT, key + r'\shell\open\command')
                match = re.match(r'\s*"?([^"]*?\\osu!\.exe)(?:"|\s|$)', os.path.expandvars(command), re.I)
                if match and 'osulazer' not in match[1].lower():
                    yield Path(match[1]).parent
            except OSError:
                pass
    for key in ('LOCALAPPDATA', 'ProgramFiles', 'ProgramFiles(x86)'):
        if os.environ.get(key):
            yield Path(os.environ[key]) / 'osu!'


def beatmaps(directory):
    cfg = directory / ('osu!.' + os.environ.get('USERNAME','') + '.cfg')
    try:
        with cfg.open(encoding='utf-8-sig', errors='replace') as lines:
            for line in lines:
                key, sep, value = line.partition('=')
                if sep and key.strip() == 'BeatmapDirectory' and value.strip():
                    return directory / os.path.expandvars(value.strip().strip('"'))
    except OSError:
        pass
    return directory / 'Songs'


def songs():
    saved = read().get('songs')
    if saved and saved.is_dir():
        return saved
    for folder in dict.fromkeys(installations()):
        if (folder / 'osu!.exe').is_file():
            root = beatmaps(folder)
            if root.is_dir():
                return root.resolve()
    return None


def choose(kind, initial=None):
    # Run Tk on a separate process's main thread, leaving the video loop responsive.
    args = ['--choose'] if getattr(sys, 'frozen', False) else ['-m', 'backend.paths']
    if ARCHIVE:
        args = ['-B', '-X', 'utf8', str(ARCHIVE), '--choose']
    # The desktop engine blocks on stdin until the host exits. On Windows,
    # inheriting that pipe can block the chooser's Python startup until then.
    result = subprocess.run([sys.executable, *args, kind, str(initial or Path.home())],
                            cwd=CONFIG.parents[1], stdin=subprocess.DEVNULL,
                            stdout=subprocess.PIPE, check=True,
                            creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
    if not result.stdout:
        return None
    path = Path(result.stdout.decode('utf8')).resolve(strict=True)
    if kind == 'collection':
        if not path.is_file() or path.suffix.lower() != '.db':
            raise ValueError('请选择 collection.db 文件')
        return path
    if kind in ('songs', 'library') and (path / 'osu!.exe').is_file():
        path = beatmaps(path).resolve(strict=True)
    if not path.is_dir():
        raise NotADirectoryError
    return path


def dialog(kind, initial):
    import tkinter as tk
    from tkinter.filedialog import askdirectory, askopenfilename
    window = tk.Tk()
    window.withdraw()
    window.attributes('-topmost', True)
    title = '选择 osu!stable 谱面文件夹（通常为 Songs）' if kind=='songs' else '选择包含 .osz 的下载文件夹'
    if kind == 'library':
        title = '选择 stable 的 Songs 目录或 lazer 的数据目录'
    if kind == 'lazer':
        title = '选择 osu!lazer 数据目录（包含 client.realm 和 files）'
    if kind == 'skin':
        title = '选择皮肤文件夹（包含 skin.ini 或皮肤素材）'
    if kind == 'collection':
        selected = askopenfilename(parent=window, title='选择 osu!stable 的 collection.db',
                                   initialdir=initial, filetypes=[('osu! collection', '*.db')])
    else:
        selected = askdirectory(parent=window, title=title, initialdir=initial, mustexist=True)
    window.destroy()
    if selected:
        sys.stdout.buffer.write(selected.encode('utf8'))


if __name__ == '__main__':
    dialog(*sys.argv[1:])
