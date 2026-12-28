"""osu!lazer library. Read a Realm snapshot, never open the live database."""
import ctypes as c
import hashlib
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

from . import paths


class LazerError(Exception):
    pass


def detect():
    home = Path(os.environ.get('APPDATA', Path.home()/'AppData/Roaming'))/'osu'
    try:
        for line in (home/'storage.ini').read_text('utf-8-sig').splitlines():
            key, _, value = line.partition('=')
            if key.strip() == 'FullPath' and Path(value.strip()).is_absolute():
                return Path(value.strip())
    except (OSError, UnicodeError):
        pass
    return home


def available(folder):
    return bool(folder and (folder/'client.realm').is_file() and (folder/'files').is_dir())


def locate():
    saved = paths.read().get('lazer')
    if available(saved):
        return saved
    folder = detect()
    return folder.resolve() if available(folder) else None


def installation():
    # Never load assemblies from a user-selected data folder.
    return Path.home()/'AppData/Local/osulazer/current'


# Dynamic Realm API avoids coupling this reader to osu.Game's model classes.
READER = r"""
using System;
using System.IO;
using Realms;
class ReadSets {
 public static void Main(string[] args) {
  var config = new RealmConfiguration(args[0]) {IsReadOnly=true, IsDynamic=true};
  using (var db = Realm.GetInstance(config))
  using (var output = new StreamWriter(args[1])) {
   foreach (var set in db.DynamicApi.All("BeatmapSet")) {
    var s = set.DynamicApi;
    if(s.Get<bool>("DeletePending") || s.Get<bool>("Protected")) continue;
    output.WriteLine("@" + s.Get<Guid>("ID").ToString("N") + "\t" + s.Get<long>("OnlineID"));
    foreach(var entry in s.GetList<IEmbeddedObject>("Files")) {
     var file = entry.DynamicApi.Get<IRealmObject>("File");
     string name = entry.DynamicApi.Get<string>("Filename");
     if(file==null || String.IsNullOrEmpty(name) || name.IndexOfAny(new char[]{'\n','\r','\t'})>=0)continue;
     output.WriteLine(file.DynamicApi.Get<string>("Hash")+"\t"+name);
    }
   }
  }
 }
}
"""


def run(folder):
    runtime = installation()
    # Run only in a short-lived process. Use lazer's own .NET runtime and Realm.
    with os.add_dll_directory(str(runtime)):
        core = c.WinDLL(str(runtime/'coreclr.dll'))
    def vector(*values):
        return (c.c_char_p*len(values))(*(str(v).encode('utf8') for v in values))
    keys = vector('TRUSTED_PLATFORM_ASSEMBLIES', 'NATIVE_DLL_SEARCH_DIRECTORIES', 'APP_PATHS')
    values = vector(';'.join(str(f) for f in runtime.glob('*.dll')), runtime, runtime)
    handle, domain, result = c.c_void_p(), c.c_uint(), c.c_uint()
    status = core.coreclr_initialize(sys.executable.encode('utf8'), b'LazerReader', len(keys),
                                     keys, values, c.byref(handle), c.byref(domain))
    if status:
        return 1
    args = vector(folder/'client.realm', folder/'sets.tsv')
    status = core.coreclr_execute_assembly(handle, domain, len(args), args,
                                           str(folder/'Reader.dll').encode('utf8'), c.byref(result))
    core.coreclr_shutdown(handle, domain)
    return status or result.value


def read_sets(root):
    db = root/'client.realm'
    if not db.is_file() or not (root/'files').is_dir():
        raise LazerError('请选择同时包含 client.realm 和 files 的 osu!lazer 数据目录')
    runtime = installation()
    if not all((runtime/name).is_file() for name in ('Realm.dll', 'coreclr.dll', 'realm-wrappers.dll')):
        raise LazerError('未找到本机 osu!lazer 客户端运行库，请先安装 Windows 桌面版 osu!lazer')
    compiler = Path(os.environ['WINDIR'])/'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    refs = ('System.Private.CoreLib', 'System.Runtime', 'System.Linq.Expressions',
            'System.Linq.Queryable', 'System.Collections', 'Realm', 'MongoDB.Bson', 'System.Linq')
    with TemporaryDirectory(prefix='osu-reader-') as temp:
        folder = Path(temp)
        opts = dict(cwd=folder, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL, check=True, timeout=120,
                    creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        try:
            before = db.stat()
            shutil.copyfile(db, folder/'client.realm')
            if before.st_mtime_ns != db.stat().st_mtime_ns:
                raise LazerError('曲库正在写入，请关闭 osu!lazer 后重试')
            (folder/'Reader.cs').write_text(READER, 'utf8')
            subprocess.run([compiler, '/noconfig', '/nologo', '/nostdlib', '/target:exe',
                            '/out:Reader.dll', *['/r:'+str(runtime/(name+'.dll')) for name in refs],
                            'Reader.cs'], **opts)
            # CoreCLR and native Realm are isolated from the long-running player.
            if getattr(sys, 'frozen', False):
                args = [sys.executable, '--lazer-reader']
            elif paths.ARCHIVE:
                args = [sys.executable, '-B', paths.ARCHIVE, '--lazer-reader']
            else:
                args = [sys.executable, '-B', '-m', 'backend.lazer']
                opts['cwd'] = paths.BASE
            subprocess.run([*args, folder], **opts)
        except (OSError, subprocess.SubprocessError) as exc:
            raise LazerError('读取 lazer 失败，请关闭游戏，检查客户端版本与临时目录空间后重试') from exc
        with (folder/'sets.tsv').open(encoding='utf-8-sig') as stream:
            yield from groups(stream)


def groups(stream):
    current = None
    for line in stream:
        key, _, value = line.rstrip('\r\n').partition('\t')
        if re.fullmatch(r'@[0-9a-f]{32}', key):
            if current:
                yield current
            current = (key[1:], value, [])
        elif current and re.fullmatch(r'[0-9a-f]{64}', key):
            current[2].append((key, value))
    if current:
        yield current


def materialize(root, cache, known, progress):
    from .imports import ASSETS, safe_parts
    files = (root/'files').resolve()
    cache.mkdir(parents=True, exist_ok=True)
    if cache.resolve() != cache.absolute() or files.stat().st_dev != cache.stat().st_dev:
        raise LazerError('为避免复制整个曲库，请将播放器放在与 lazer 数据同一磁盘分区的普通目录中')
    pending = [row for row in read_sets(root) if row[1] not in known]
    folders, skipped = [], 0
    for i, (uid, _, entries) in enumerate(pending, 1):
        progress(i, len(pending))
        # Additions and removals create a new view without changing the old index.
        digest = hashlib.sha256(str((files, entries)).encode()).hexdigest()[:16]
        dest = cache/('lazer-'+uid+'-'+digest)
        if dest.exists():
            if dest.is_dir() and dest.resolve() == dest and (dest/'.links').is_file():
                folders.append(dest)
            continue
        with TemporaryDirectory(dir=cache) as staging:
            stage = Path(staging)
            links = []
            for token, name in entries:
                if Path(name).suffix.lower() not in ASSETS:
                    continue
                try:
                    parts = safe_parts(name)
                except ValueError:
                    continue
                source = files/token[0]/token[:2]/token
                if not source.is_file() or source.resolve() != source:
                    continue
                link = stage.joinpath(*parts)
                if link.exists():
                    continue
                try:
                    link.parent.mkdir(parents=True, exist_ok=True)
                    link.hardlink_to(source)
                    links.append(str(link.stat().st_ino)+'\t'+name)
                except OSError as exc:
                    raise LazerError('无法建立 lazer 文件链接，请检查 NTFS 硬链接支持和目录权限') from exc
            if not any(stage.glob('*.osu')):
                skipped += 1
                continue
            (stage/'.links').write_text('\n'.join(links), 'utf8')
            stage.rename(dest)
            folders.append(dest)
    return folders, skipped


def release(cache, active):
    # Retire only links recorded by this player, never follow a junction or a
    # replacement file. A playing file may still be locked; retry on next scan.
    from .imports import safe_parts
    if not cache.is_dir() or cache.resolve() != cache:
        return
    for folder in cache.glob('lazer-*'):
        if folder in active or not re.fullmatch(r'lazer-[0-9a-f]{32}-[0-9a-f]{16}', folder.name):
            continue
        marker = folder/'.links'
        try:
            if marker.resolve() != marker or not marker.is_file():
                continue
            parents = set()
            for line in marker.read_text('utf8').split('\n'):
                inode, name = line.split('\t', 1)
                link = folder.joinpath(*safe_parts(name))
                if link.resolve() != link:
                    continue
                if link.exists() and link.stat().st_ino == int(inode):
                    link.unlink()
                parent = link.parent
                while parent != folder:
                    parents.add(parent)
                    parent = parent.parent
            for sub in sorted(parents, reverse=True):
                if sub.exists():
                    sub.rmdir()
            marker.unlink()
            folder.rmdir()
        except (OSError, ValueError, RuntimeError):
            continue


if __name__ == '__main__':
    sys.exit(run(Path(sys.argv[1])))
