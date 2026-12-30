"""Private backend for the Windows host. Closing its stdin ends this instance."""
import asyncio
import os
from pathlib import Path
import sys
import time

if not __package__ and not getattr(sys, 'frozen', False) and Path(__file__).name == 'engine.py':
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from backend import paths


def diagnose():
    import importlib
    import re
    print('Python ' + sys.version.split()[0] + '  ·  ' + sys.executable)
    if sys.version_info < (3, 11):
        print('需要 Python 3.11 或更新版本，请更新 PATH。')
        return 1
    missing = []
    for module, package, minimum in [('aiohttp', 'aiohttp', (3, 10)), ('cv2', 'opencv-python', (4, 10)),
                                     ('win32cred', 'pywin32', (306,)), ('tkinter', 'tkinter', ())]:
        try:
            loaded = importlib.import_module(module)
            version = getattr(loaded, '__version__', '')
            if module == 'win32cred':
                from importlib.metadata import version as installed
                version = installed(package)
            if minimum:
                numbers = tuple(map(int, re.findall(r'\d+', version)[:len(minimum)]))
                if numbers < minimum or (module != 'win32cred' and numbers[0] > minimum[0]):
                    print('版本偏低或不兼容  ' + package + ' ' + version)
                    missing.append(package)
                    continue
            print('通过  ' + package + ' ' + version)
        except Exception:
            print('缺失或不可用  ' + package)
            missing.append(package)
    try:
        import rosu_pp_py
        print('通过  rosu-pp-py')
    except (ImportError, OSError):
        missing.append('rosu-pp-py')
        print('可选组件 rosu-pp-py 不可用，数据库缺失的星级将尝试联网查询。')
    if 'tkinter' in missing:
        print('请在 Python 安装器中启用 Tcl/Tk。')
    specs = {'aiohttp': 'aiohttp>=3.10,<4', 'opencv-python': 'opencv-python>=4.10,<5',
             'pywin32': 'pywin32>=306', 'rosu-pp-py': 'rosu-pp-py==4.0.2'}
    packages = [f'"{specs[p]}"' for p in missing if p in specs]
    if packages:
        print('可复制以下命令到终端安装或更新相关组件')
        print('python -m pip install ' + ' '.join(packages))
    if 'pywin32' in missing:
        print('pywin32 用于保存官网凭据，建议 306 或更新版本，不影响本地播放。')
    return 1 if set(missing) - {'pywin32', 'rosu-pp-py'} else (2 if missing else 0)


def startup_progress():
    previous = None
    last = 0
    def report(stage, done, total):
        nonlocal previous, last
        now = time.monotonic()
        if stage != previous or done == total or now - last >= .1:
            print('PROGRESS', stage, done, total, flush=True)
            last, previous = now, stage
    return report


async def serve():
    import cv2  # Load native codecs before accepting thumbnail requests.
    from backend.video_bridge import Bridge, library

    report = startup_progress()
    report('locate', 0, 0)
    if not library.ensure_index(report):
        print('CANCEL', flush=True)
        return
    server = Bridge()
    report('service', 0, 0)
    await server.start()
    try:
        print('READY ' + server.url, flush=True)
        await asyncio.to_thread(os.read, 0, 1)
        if server.importer.busy:
            await server.importer.task
    finally:
        await server.runner.cleanup()


if __name__ == '__main__':
    if sys.argv[1:2] == ['--mobile-service']:
        from backend.mobile_service import run_worker
        run_worker()
    elif sys.argv[1:2] == ['--diagnose']:
        sys.exit(diagnose())
    elif sys.argv[1:2] == ['--lazer-reader']:
        from backend import lazer
        sys.exit(lazer.run(Path(sys.argv[2])))
    elif sys.argv[1:2] == ['--choose']:
        paths.dialog(*sys.argv[2:])
    else:
        if getattr(sys, 'frozen', False):
            os.environ['PATH'] = str(Path(sys.executable).parent) + os.pathsep + os.environ['PATH']
        asyncio.run(serve())
