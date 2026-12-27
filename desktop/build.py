"""Build the Windows x64 portable desktop distribution from the repository."""
import filecmp
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import ZipFile, ZIP_DEFLATED

root = Path(__file__).resolve().parents[1]
os.chdir(root)
unknown = set(sys.argv[1:]) - {'--lite', '--ui-only', '--reuse-engine', '--zip'}
if unknown:
    sys.exit('Unknown build options: ' + ', '.join(sorted(unknown)))
lite = '--lite' in sys.argv
out = root / 'dist' / 'osu-player'
out.mkdir(parents=True, exist_ok=True)
if '--ui-only' in sys.argv and not (out/'runtime/engine.exe').is_file():
    if (out/'engine.pyz').is_file():
        lite = True
    elif not lite:
        sys.exit('No existing engine. Build with --lite or run a full build first.')
lib = Path(sys.prefix) / 'Lib/site-packages/webview/lib'
csc = Path(os.environ['WINDIR']) / 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'

if lite:
    # The Python standard library can run a compressed application directly.
    with ZipFile(out/'engine.pyz', 'w', ZIP_DEFLATED, compresslevel=9) as archive:
        archive.write('desktop/engine.py', '__main__.py')
        for source in sorted(Path('backend').glob('*.py')):
            archive.write(source, source.as_posix())
elif '--ui-only' not in sys.argv:
    if '--reuse-engine' not in sys.argv:
        subprocess.run([sys.executable,'-m','PyInstaller','--noconfirm','--clean','--noupx',
            '--hidden-import','win32timezone','--onedir','--name','engine','--paths','.','--specpath','build','--workpath','build/work',
            '--distpath','build/out','--log-level','WARN','desktop/engine.py'],check=True)
    runtime = out / 'runtime'
    shutil.copytree('build/out/engine', runtime, dirs_exist_ok=True)
    for name in ['ffmpeg.exe','ffprobe.exe']:
        shutil.copy2(shutil.which(name) or name, runtime)
    license = Path(shutil.which('ffmpeg.exe')).parents[1] / 'LICENSE'
    if license.is_file():
        shutil.copy2(license,runtime/'FFmpeg-LICENSE.txt')

html = Path('index.html').read_text('utf8')
html = html.replace('<link rel="stylesheet" href="web/style.css">',
                    '<style>'+Path('web/style.css').read_text('utf8')+'</style>')
html = re.sub(r'<script src="(web/[^"]+)"></script>',
              lambda m:'<script>'+Path(m[1]).read_text('utf8')+'</script>', html)

refs = ['Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll']
for source in [*(lib/name for name in refs),lib/'runtimes/win-x64/native/WebView2Loader.dll']:
    target = out/source.name
    if not source.exists() and target.is_file():
        continue
    if not source.exists():
        sys.exit('Missing WebView2 SDK files. Install pywebview==6.2.1 in the build environment.')
    if not target.exists() or not filecmp.cmp(source,target,shallow=False):
        shutil.copy2(source,target)

html = html.replace('<script src=".cache/decoder.js"></script>',
                    '<script>window.mvDecoder="__BRIDGE_URL__"</script>')
with TemporaryDirectory(dir=out.parent, prefix='compile-') as staging:
    resource = Path(staging) / 'ui.bin'
    resource.write_text(html, encoding='utf8')
    program = Path(staging) / 'Player.exe'
    subprocess.run([str(csc),'/nologo','/utf8output','/target:winexe','/platform:x64','/optimize+','/codepage:65001',
                    '/win32manifest:'+str(root/'desktop/Player.manifest'),
                    '/resource:'+str(resource)+',ui','/out:'+str(program),
                    *(['/define:LITE'] if lite else []),
                    *['/reference:'+str(out/name) for name in refs], str(root/'desktop/Player.cs'),
                    str(root/'desktop/Startup.cs')],check=True)
    shutil.copy2(program,out/'osu! player.exe')
if '--zip' in sys.argv:
    # Export only program files. The local copy can already contain a personal library.
    package = out.parent / ('osu-player-win-x64.zip' if lite else 'osu-player-full-win-x64.zip')
    with ZipFile(package,'w',compression=ZIP_DEFLATED,compresslevel=5) as archive:
        for name in [*refs,'WebView2Loader.dll','osu! player.exe']:
            archive.write(out/name,'osu-player/'+name)
        if lite:
            archive.write(out/'engine.pyz','osu-player/engine.pyz')
        else:
            for path in sorted((out/'runtime').rglob('*')):
                if path.is_file():
                    archive.write(path,path.relative_to(out.parent))
    print(package)
print(out)
