"""Windows login worker for the existing read-only mobile HTTPS service."""
import asyncio
import hashlib
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys

from aiohttp import ClientError, ClientSession, ClientTimeout, web

from . import library, paths
from .mobile import Mobile, read_index

RUN_KEY = r'Software\Microsoft\Windows\CurrentVersion\Run'


def startup_command():
    if paths.ARCHIVE or getattr(sys, 'frozen', False):
        return [str(paths.BASE / 'osu! player.exe'), '--mobile-service']
    return [str(Path(sys.executable).with_name('pythonw.exe')), '-B', '-X', 'utf8',
            str(paths.BASE / 'desktop/engine.py'), '--mobile-service']


def registration(enable=None):
    if sys.platform != 'win32':
        if enable:
            raise OSError('Windows only')
        return False
    import winreg
    # Independent portable copies must never remove each other's startup entries.
    name = 'osu!player Mobile ' + hashlib.sha256(str(paths.BASE).casefold().encode()).hexdigest()[:12]
    command = subprocess.list2cmdline(startup_command())
    if enable:
        if len(command) > 260 or not Path(startup_command()[0]).is_file():
            raise OSError('Invalid startup path')
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, RUN_KEY) as key:
            winreg.SetValueEx(key, name, 0, winreg.REG_SZ, command)
        return True
    try:
        access = winreg.KEY_QUERY_VALUE | (winreg.KEY_SET_VALUE if enable is False else 0)
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, RUN_KEY, 0, access) as key:
            if winreg.QueryValueEx(key, name)[0] != command:
                return False
            if enable is False:
                winreg.DeleteValue(key, name)
                return False
            return True
    except FileNotFoundError:
        return False


def write_json(path, data):
    temp = path.with_suffix('.tmp')
    temp.write_text(json.dumps(data, ensure_ascii=False), 'utf8')
    temp.replace(path)


class Worker:
    def __init__(self):
        self.server = Mobile()
        self.endpoint = self.server.directory/'control.json'
        self.snapshot = self.server.directory/'playlists.json'
        self.secret = secrets.token_hex(32)
        self.exit = asyncio.Event()
        self.lock = asyncio.Lock()
        self.modified = None
        self.lists = []

    async def refresh(self):
        async with self.lock:
            server = self.server
            stamp = library.INDEX.stat().st_mtime_ns
            if not server.runner:
                state = await server.command('{"action":"status"}')
                result = await server.command(json.dumps(dict(action='start',host=state['host'],
                                                               port=state['port'], playlists=self.lists)))
                if result.get('active'):
                    self.modified = stamp
            elif stamp != self.modified:
                rows, catalog = await asyncio.to_thread(read_index)
                library.set_root(paths.songs())
                server.rows, server.catalog = rows, catalog
                server.assets.clear()
                server.set_playlists(self.lists)
                self.modified = stamp

    async def manage(self, request):
        if ('Origin' in request.headers or
                not secrets.compare_digest(request.headers.get('Authorization','').encode(),
                                           ('Bearer '+self.secret).encode())):
            raise web.HTTPForbidden()
        data = await request.json()
        async with self.lock:
            action = data['action']
            if action == 'shutdown':
                self.exit.set()
                await self.server.stop()
            elif action == 'playlists':
                self.lists = data['playlists']
                self.server.set_playlists(self.lists)
                write_json(self.snapshot, self.lists)
            elif action not in ('approve','reject','revoke','status'):
                raise web.HTTPBadRequest()
            else:
                return web.json_response(await self.server.command(json.dumps(data)))
            return web.json_response(self.server.status())

    async def run(self):
        try:
            self.lists = json.loads(self.snapshot.read_text('utf8'))
        except (ValueError, OSError):
            self.lists = []
        app = web.Application(client_max_size=4*1024*1024)
        app.router.add_post('/control', self.manage)
        runner = web.AppRunner(app, access_log=None)
        await runner.setup()
        try:
            await web.TCPSite(runner, '127.0.0.1', 0).start()
            write_json(self.endpoint, dict(port=runner.addresses[0][1], token=self.secret))
            while registration() and not self.exit.is_set():
                try:
                    await self.refresh()
                except (OSError, ValueError, KeyError, TypeError):
                    # The music drive, index or VPN may become available after login.
                    pass
                try:
                    await asyncio.wait_for(self.exit.wait(), 5)
                except TimeoutError:
                    pass
        finally:
            self.endpoint.unlink(missing_ok=True)
            await runner.cleanup()
            await self.server.stop()


def run_worker():
    if not registration():
        return
    import msvcrt
    worker = Worker()
    worker.server.directory.mkdir(exist_ok=True)
    with (worker.server.directory/'worker.lock').open('a+b') as guard:
        try:
            msvcrt.locking(guard.fileno(), msvcrt.LK_NBLCK, 1)
        except OSError:
            return
        asyncio.run(worker.run())


class Controller:
    """Bridge shutdown owns only the manual listener, never the login worker."""
    def __init__(self):
        self.manual = Mobile()
        self.lock = asyncio.Lock()

    async def stop(self):
        async with self.lock:
            await self.manual.stop()

    async def forward(self, data):
        endpoint = json.loads((self.manual.directory/'control.json').read_text('utf8'))
        url = 'http://127.0.0.1:%d/control' % int(endpoint['port'])
        async with ClientSession(timeout=ClientTimeout(total=6)) as client:
            async with client.post(url, json=data, allow_redirects=False,
                                   headers={'Authorization':'Bearer '+endpoint['token']}) as response:
                response.raise_for_status()
                return await response.json()

    async def connect(self, data):
        try:
            return await self.forward(data)
        except (FileNotFoundError, ClientError, TimeoutError):
            subprocess.Popen(startup_command(), cwd=paths.BASE, stdin=subprocess.DEVNULL,
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                             creationflags=subprocess.CREATE_NO_WINDOW)
        for _ in range(40):
            await asyncio.sleep(.15)
            try:
                return await self.forward(data)
            except (FileNotFoundError, ClientError, TimeoutError):
                continue
        raise OSError('Background service did not start')

    async def command(self, raw):
        async with self.lock:
            enabled = False
            try:
                data = json.loads(raw)
                action = data['action']
                if action not in ('status','start','stop','playlists','background','approve','reject','revoke'):
                    return dict(error='未知的手机服务操作。')
                enabled = registration()
                if action == 'background' and not enabled:
                    # Check the selected address and save it before handing off.
                    state = await self.manual.command(json.dumps(dict(data, action='start')))
                    if not state.get('active'):
                        return state
                    try:
                        write_json(self.manual.directory/'playlists.json', data.get('playlists', []))
                        enabled = registration(True)
                    finally:
                        # Never leave an unreported manual server running after a failed handoff.
                        await self.manual.stop()
                if enabled and action == 'stop':
                    registration(False)
                    try:
                        await self.forward(dict(action='shutdown'))
                    except (OSError, ClientError, TimeoutError):
                        pass  # The worker also checks the registry on every refresh.
                    enabled = False
                if enabled:
                    if action in ('background','start'):
                        data['action'] = 'status'
                    state = await self.connect(data)
                else:
                    state = await self.manual.command(raw)
                return dict(state, background=enabled)
            except (OSError, ValueError, KeyError, TypeError, ClientError):
                # Keep the opt-out control usable even if the worker cannot launch.
                state = await self.manual.command('{"action":"status"}')
                return dict(state, background=enabled, warning='后台服务不可用，请检查启动项、程序路径和曲库目录权限。')
