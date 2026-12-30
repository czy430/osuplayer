"""Opt-in, read-only Android listener. Administration stays on the loopback bridge."""
import asyncio
import base64
import datetime
import hashlib
import ipaddress
import json
import mimetypes
from pathlib import Path
import re
import socket
import ssl
import time
from urllib.request import url2pathname

from aiohttp import web

from . import auto, library, mv_index


def tls(folder):
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    pem = folder / 'identity.pem'
    if not pem.exists():
        key = ec.generate_private_key(ec.SECP256R1())
        name = x509.Name([x509.NameAttribute(x509.NameOID.COMMON_NAME, 'osu!player')])
        now = datetime.datetime.now(datetime.timezone.utc)
        cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name)
                .public_key(key.public_key()).serial_number(x509.random_serial_number())
                .not_valid_before(now - datetime.timedelta(days=1))
                .not_valid_after(now + datetime.timedelta(days=3650))
                .sign(key, hashes.SHA256()))
        tmp = pem.with_suffix('.tmp')
        tmp.write_bytes(cert.public_bytes(serialization.Encoding.PEM) +
                        key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                          serialization.NoEncryption()))
        tmp.replace(pem)
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.minimum_version = ssl.TLSVersion.TLSv1_2
    context.load_cert_chain(pem)
    cert = x509.load_pem_x509_certificate(pem.read_bytes())
    return context, cert.fingerprint(hashes.SHA256()).hex()[:16]


def read_index():
    rows = json.loads(library.INDEX.read_text('utf8').removeprefix('window.osuLibrary='))['songs']
    fields = ('id', 'Title', 'Artist', 'TitleUnicode', 'ArtistUnicode', 'hasStandard', 'duration',
              'versionOf', 'versions', 'Source', 'Tags', 'setId', 'lazer', 'Creator')
    public = []
    for row in rows:
        if row.get('copyOf'):
            continue
        item = {k: row[k] for k in fields if k in row}
        item['bpm'] = (row.get('bpm') or {}).get('main')
        item['hasMV'] = bool(row.get('mv'))
        if not row.get('lazer') and row.get('folder'):
            item['folder'] = Path(row['folder']).name
        if row.get('group'):
            item['group'] = hashlib.sha256(row['group'].encode()).hexdigest()[:16]
        public.append(item)
    return {row['id']: row for row in rows}, json.dumps(public, ensure_ascii=False).encode()


def mapper(row):
    """Read only the selected audio's metadata for pre-Creator indexes."""
    result = {k: row[k] for k in ('Creator', 'setId') if row.get(k)}
    if result.get('Creator') and result.get('setId'):
        return result
    base = library.CACHE/'lazer' if row.get('lazer') else library.ROOT
    name = row.get('folder', '')
    if not base or not name or Path(name).name != name or ':' in name or name in ('.','..'):
        return result
    folder = (base/name).resolve()
    if folder.parent != base.resolve():
        return result
    for path in sorted(folder.glob('*.osu')):
        try:
            if path.resolve().parent != folder:
                continue
            with path.open('rb') as stream:
                sections = mv_index.events(stream.read(65536).partition(b'[HitObjects]')[0])
            general = auto.fields(sections.get(b'general', b''))
            track = library.asset(folder, general.get('AudioFilename', ''), library.AUDIO)
            if not track or library.song_id(track) != row['id']:
                continue
            metadata = auto.fields(sections.get(b'metadata', b''))
            number = metadata.get('BeatmapSetID', '')
            if re.fullmatch(r'[1-9]\d{0,9}', number):
                result.setdefault('setId', number)
            if metadata.get('Creator'):
                result.setdefault('Creator', metadata['Creator'])
                break
        except (OSError, RuntimeError, ValueError):
            continue
    return result


def local(url):
    if not url.startswith('file:///'):
        raise web.HTTPNotFound()
    return Path(url2pathname(url[5:])).resolve()


class Mobile:
    def __init__(self):
        self.lock = asyncio.Lock()
        self.runner = None
        self.directory = library.CACHE / 'mobile'
        self.config = self.directory / 'devices.json'
        self.devices = {}
        self.pending = {}
        self.clients = {}
        self.host = ''
        self.port = 17832
        self.pin = ''
        self.rows = {}
        self.assets = {}
        self.playlists = []
        self.limit = asyncio.Semaphore(2)

    def save(self):
        tmp = self.config.with_suffix('.tmp')
        tmp.write_text(json.dumps(dict(host=self.host, port=self.port, devices=self.devices)), 'utf8')
        tmp.replace(self.config)

    def status(self):
        try:
            addresses = sorted(set(socket.gethostbyname_ex(socket.gethostname())[2]))
        except OSError:
            addresses = []
        self.pending = {k: v for k, v in self.pending.items() if v[1] > time.monotonic()}
        def describe(rows):
            return [dict(id=k[:16], name=v[0]) for k, v in rows.items()]
        return dict(active=bool(self.runner), host=self.host, port=self.port, addresses=addresses,
                    pin=self.pin, pending=describe(self.pending), devices=describe(self.devices))

    async def command(self, raw):
        async with self.lock:
            try:
                self.directory.mkdir(exist_ok=True)
                if not self.runner and self.config.exists():
                    state = json.loads(self.config.read_text('utf8'))
                    self.host, self.port, self.devices = state['host'], state['port'], state['devices']
                data = json.loads(raw)
                action = data['action']
                if action == 'start' and not self.runner:
                    ip = ipaddress.IPv4Address(data['host'])
                    port = int(data['port'])
                    if ip.is_unspecified or ip.is_multicast or not 1024 <= port <= 65535:
                        raise ValueError
                    await self.start(str(ip), port)
                    self.set_playlists(data.get('playlists', []))
                elif action == 'playlists' and self.runner:
                    self.set_playlists(data['playlists'])
                elif action == 'stop':
                    await self.stop()
                elif action in ('approve', 'reject', 'revoke'):
                    records = self.devices if action == 'revoke' else self.pending
                    key = next((k for k in records if k[:16] == data['id']), None)
                    if key:
                        record = records.pop(key)
                        if action == 'approve' and self.runner and record[1] > time.monotonic():
                            self.devices[key] = [record[0], int(time.time())]
                        if action == 'revoke':
                            self.disconnect(key)
                        self.save()
                return self.status()
            except ImportError:
                return dict(error='请为播放器的 Python 安装 cryptography 后重启。')
            except (OSError, ValueError, KeyError, TypeError):
                return dict(error='请检查本机 IPv4、端口占用和 .cache/mobile 的读写权限。')

    def disconnect(self, key):
        for transport in self.clients.pop(key, set()):
            transport.abort()

    async def stop(self):
        runner, self.runner = self.runner, None
        for key in list(self.clients):
            self.disconnect(key)
        self.pending.clear()
        if runner:
            await runner.cleanup()
        self.pin = ''
        self.rows.clear()
        self.assets.clear()
        self.playlists.clear()
        self.catalog = b''

    async def start(self, host, port):
        context, pin = await asyncio.to_thread(tls, self.directory)
        self.rows, self.catalog = await asyncio.to_thread(read_index)
        app = web.Application(middlewares=[self.authorize], client_max_size=1024)
        app.router.add_post('/pair', self.pair)
        app.router.add_head('/session', self.session)
        app.router.add_get('/library', self.index)
        app.router.add_get('/playlists', self.lists)
        app.router.add_get('/song/{id}/{kind}', self.song)
        app.router.add_get('/media/{key}/{tail:.*}', self.media)
        # WebView cancels open-ended video ranges on seeks and mode changes.
        # Stop reading the old file as soon as its TLS connection disappears.
        runner = web.AppRunner(app, access_log=None, shutdown_timeout=1, handler_cancellation=True)
        await runner.setup()
        try:
            await web.TCPSite(runner, host, port, ssl_context=context).start()
            self.host, self.port = host, port
            self.save()
        except Exception:
            await runner.cleanup()
            raise
        self.runner, self.pin = runner, pin

    @web.middleware
    async def authorize(self, request, handler):
        match = re.fullmatch(r'Bearer ([a-f0-9]{64})', request.headers.get('Authorization', ''))
        if not self.runner or not match or 'Origin' in request.headers:
            raise web.HTTPUnauthorized()
        key = hashlib.sha256(match[1].encode()).hexdigest()
        request['device'] = key
        if key not in self.devices:
            if request.path != '/pair':
                raise web.HTTPUnauthorized()
        else:
            group = self.clients.setdefault(key, set())
            group.difference_update([t for t in group if t.is_closing()])
            if request.transport:
                group.add(request.transport)
        response = await handler(request)
        if not response.prepared:
            response.headers['Cache-Control'] = 'private, no-store'
            response.headers['X-Content-Type-Options'] = 'nosniff'
        return response

    async def pair(self, request):
        key = request['device']
        if key in self.devices:
            return web.json_response(dict(approved=True))
        self.pending = {k: v for k, v in self.pending.items() if v[1] > time.monotonic()}
        if key not in self.pending:
            if len(self.pending) >= 8:
                raise web.HTTPTooManyRequests()
            name = re.sub(r'[^\w .+-]', '', request.query.get('name', 'Android'))[:40]
            self.pending[key] = (f'{name} · {request.remote}', time.monotonic()+90)
        return web.json_response(dict(approved=False), status=202)

    async def session(self, request):
        return web.Response()

    @staticmethod
    def json_bytes(body):
        response = web.Response(body=body, content_type='application/json', zlib_executor_size=128*1024)
        response.enable_compression()
        return response

    def set_playlists(self, lists):
        self.playlists = [dict(name=item['name'], ids=[k for k in item['ids'] if k in self.rows])
                          for item in lists]

    async def lists(self, request):
        return web.json_response(self.playlists)

    async def index(self, request):
        return self.json_bytes(self.catalog)

    def link(self, url, kind):
        revision = ''
        if kind in ('video', 'sprite'):
            try:
                revision = str(local(url).stat().st_mtime_ns)
            except OSError:
                pass
        key = hashlib.sha256((kind+url+revision).encode()).hexdigest()[:32]
        self.assets[key] = (kind, url)
        return '/media/'+key+'/'

    def visual(self, mv):
        result = dict(offset=mv.get('offset', 0), wide=mv.get('wide', False))
        if mv.get('video'):
            result['video'] = self.link(mv['video'], 'video')
        if mv.get('sb'):
            result['base'] = self.link(mv['base'], 'sprite')
            result['sb'] = [self.link(k, 'commands') for k in mv['sb']]
        return result

    async def song(self, request):
        row = self.rows.get(request.match_info['id'])
        kind = request.match_info['kind']
        if not row:
            raise web.HTTPNotFound()
        if kind == 'mapper':
            async with self.limit:
                info = await asyncio.to_thread(mapper, row)
            row.update(info)
            return web.json_response(info)
        if kind in ('audio', 'cover') and row.get(kind):
            return self.file(local(row[kind]), library.AUDIO | {'.727'} if kind == 'audio' else library.IMAGE)
        if kind == 'cinema':
            variants = row.get('mv') or []
            mv = next((m for m in variants if m.get('sb')), variants[0] if variants else {})
            return web.json_response(self.visual(mv))
        if kind not in ('list', 'play', 'modStars') or not row.get('hasStandard'):
            raise web.HTTPNotFound()
        args = dict(action=kind, folder=row['folder'], id=row['id'], key=request.query.get('key'),
                    video=True, storyboard=True)
        if kind == 'modStars':
            try:
                profiles = json.loads(request.query.get('profiles', ''))
            except (ValueError, RecursionError):
                raise web.HTTPBadRequest()
            if not isinstance(profiles, dict) or not 1 <= len(profiles) <= 8:
                raise web.HTTPBadRequest()
            args['profiles'] = profiles
        async with self.limit:
            result = await asyncio.to_thread(auto.request, json.dumps(args))
        if 'background' in result:
            result['background'] = self.visual(result['background'])
        for name, url in result.get('images', {}).items():
            if url.startswith('file:'):
                result['images'][name] = self.link(url, 'texture') + ('@2x.png' if url.lower().endswith(('%402x.png','@2x.png')) else '1.png')
        return self.json_bytes(json.dumps(result, ensure_ascii=False).encode())

    @staticmethod
    def validate(path, extensions, skin=False):
        if (path.suffix.lower() not in extensions or not path.is_file()
                or not skin and not library.media_path(path)):
            raise web.HTTPNotFound()

    def file(self, path, extensions, skin=False):
        self.validate(path, extensions, skin)
        return web.FileResponse(path)

    async def video(self, request, path):
        # WebView often abandons a range after reading only the MP4 header.
        # asyncio's TLS sendfile fallback can keep writing after the socket closes.
        self.validate(path, mv_index.VIDEO)
        size = path.stat().st_size
        partial = 'Range' in request.headers
        try:
            start, stop, _ = request.http_range.indices(size)
            if partial and (start >= stop or request.headers['Range'] == 'bytes=-0'):
                raise ValueError
        except ValueError:
            raise web.HTTPRequestRangeNotSatisfiable(headers={'Content-Range': f'bytes */{size}'})
        headers = {'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-store',
                   'X-Content-Type-Options': 'nosniff'}
        if partial:
            headers['Content-Range'] = f'bytes {start}-{stop-1}/{size}'
        response = web.StreamResponse(status=206 if partial else 200, headers=headers)
        response.content_type = mimetypes.guess_type(path.name)[0] or 'application/octet-stream'
        response.content_length = stop-start
        if request.method == 'HEAD':
            return response
        transport = request.transport
        with path.open('rb') as stream:
            stream.seek(start)
            await response.prepare(request)
            remaining = stop-start
            while remaining and transport and not transport.is_closing():
                chunk = await asyncio.to_thread(stream.read, min(128*1024, remaining))
                if transport.is_closing():
                    break
                if not chunk:
                    transport.close()
                    break
                await response.write(chunk)
                remaining -= len(chunk)
        return response

    async def media(self, request):
        kind, url = self.assets.get(request.match_info['key'], ('', ''))
        tail = request.match_info['tail']
        if kind == 'commands' and re.fullmatch('[a-f0-9]{24}', url):
            try:
                raw = await asyncio.to_thread((mv_index.DIR/(url+'.js')).read_bytes)
                data = base64.b64decode(raw.split(b'"')[3], validate=True)
                return web.Response(body=data, headers={'Content-Encoding':'gzip'}, content_type='text/plain')
            except (OSError, ValueError, IndexError):
                raise web.HTTPNotFound()
        if kind == 'sprite':
            base = local(url)
            if not tail or any(c in tail for c in ':\\\0') or '..' in tail.split('/'):
                raise web.HTTPNotFound()
            path = (base/tail).resolve()
            if path.is_relative_to(base):
                return self.file(path, library.IMAGE)
        if kind == 'video':
            return await self.video(request, local(url))
        if kind == 'texture':
            return self.file(local(url), library.IMAGE, skin=True)
        raise web.HTTPNotFound()

