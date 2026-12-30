"""Loopback-only frame decoder for local beatmap videos, launched by osu-player.cmd."""
import asyncio
from fractions import Fraction
from functools import lru_cache
import json
import os
from pathlib import Path
import secrets
import shutil
import struct
import subprocess
from tempfile import TemporaryDirectory
import time
from urllib.request import url2pathname

from aiohttp import web, WSMsgType, ClientSession, ClientTimeout, ClientError
from .library import BASE, CACHE, INDEX
from . import library, collections_db, auto, ratings
from .mv_index import VIDEO
from .catalogue import Catalogue, BrowseError
from . import credentials
from .imports import Importer
from .mobile import Mobile
from .thumbnails import thumbnail

FPS = 30
CONFIG = CACHE / 'decoder.js'
FFMPEG = shutil.which('ffmpeg') or 'ffmpeg'


@lru_cache(maxsize=128)
def video_rate(path, modified):
    # Probe only the selected compatibility video, never the whole library.
    try:
        probe = subprocess.run([
            shutil.which('ffprobe') or 'ffprobe', '-v', 'error', '-protocol_whitelist', 'file,pipe',
            '-select_streams', 'v:0', '-show_entries', 'stream=avg_frame_rate,r_frame_rate',
            '-of', 'json', str(path)], stdin=subprocess.DEVNULL, capture_output=True, check=True,
            timeout=3, creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
        stream = json.loads(probe.stdout)['streams'][0]
        for field in ('avg_frame_rate', 'r_frame_rate'):
            try:
                rate = float(Fraction(stream.get(field, '0')))
            except (ZeroDivisionError, ValueError, OverflowError):
                continue
            if 1 <= rate <= 120:
                return min(rate, 60)
    except (OSError, subprocess.SubprocessError, ValueError, KeyError, IndexError):
        pass
    return FPS


def assets():
    data=json.loads(INDEX.read_text('utf8').removeprefix('window.osuLibrary='))
    songs=data['songs']
    covers={row['cover'] for row in songs if row.get('cover')}
    covers.update(bg['url'] for row in songs for bg in row.get('backgrounds',[]))
    return {m['video'] for row in songs for m in row.get('mv',[]) if m.get('video')},covers

def catalog():
    return assets()[0]

def sparse_avi(path):
    if path.suffix.lower()!='.avi':
        return False
    with path.open('rb') as handle:
        header=handle.read(4096)
    pos=header.find(b'strh')
    if pos<0 or pos+36>len(header) or header[pos+8:pos+12]!=b'vids':
        return False
    scale,rate=struct.unpack_from('<II',header,pos+28)
    return scale>0 and rate>120*scale


class TimestampFrames:
    """Read sparse AVIs by decoded timestamps, ignoring unreliable seek indexes."""
    def __init__(self,path):
        self.path=path
        self.cap=None
        self.position=-1

    def _read(self,index):
        import cv2
        if not self.cap or index<self.position:
            if self.cap:
                self.cap.release()
            self.cap=cv2.VideoCapture(str(self.path),cv2.CAP_FFMPEG)
            if not self.cap.grab():
                raise ValueError('cannot open AVI')
            self.origin=self.cap.get(cv2.CAP_PROP_POS_MSEC)
            self.timestamp=0
            self.last=None
        self.position=index
        if self.last and self.timestamp>=index:
            return self.last
        while self.timestamp<index:
            if not self.cap.grab():
                return None
            self.timestamp=(self.cap.get(cv2.CAP_PROP_POS_MSEC)-self.origin)*FPS/1000
        ok,frame=self.cap.retrieve()
        if not ok:
            raise ValueError('invalid AVI frame')
        self.last=cv2.imencode('.jpg',frame,[cv2.IMWRITE_JPEG_QUALITY,90])[1].tobytes()
        return self.last

    async def read(self,index):
        return await asyncio.to_thread(self._read,index)

    async def close(self):
        if self.cap:
            self.cap.release()


def decoder(path):
    return TimestampFrames(path) if sparse_avi(path) else Frames(path)


class Frames:
    def __init__(self,path):
        self.path=path
        self.fps=FPS
        self.process=None
        self.position=-1
        self.last=None
        self.slow_seek=False

    async def close(self):
        proc,self.process=self.process,None
        if proc:
            if proc.returncode is None:
                try:
                    proc.kill()
                except ProcessLookupError:
                    pass
            await proc.communicate()

    async def seek(self,index):
        await self.close()
        self.position=index-1
        self.last=None
        skip=['-ss',f'{index/self.fps:.6f}'] if index else []
        self.process=await asyncio.create_subprocess_exec(
            FFMPEG,'-nostdin','-v','error','-protocol_whitelist','file,pipe',
            *([] if self.slow_seek else skip),'-threads','3','-i',str(self.path),
            *(skip if self.slow_seek else []),
            '-map','0:v:0','-an','-sn','-dn','-filter_threads','2',
            '-vf',rf'fps={self.fps:.8f},scale=min(1280\,iw):-2','-threads','2',
            '-c:v','mjpeg','-q:v','3','-f','mpjpeg','pipe:1',
            stdin=asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.PIPE,stderr=asyncio.subprocess.DEVNULL,
            creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))

    async def read(self,index):
        try:
            return await asyncio.wait_for(self._read(index),timeout=15 if self.slow_seek else 3)
        except (asyncio.TimeoutError,ValueError):
            if not index or self.slow_seek:
                raise
            # Some AVI indexes stall FFmpeg's input seek. Decode up to the timestamp.
            self.slow_seek=True
            await self.close()
            return await asyncio.wait_for(self._read(index),timeout=15)

    async def _read(self,index):
        if not self.process or index<self.position or index-self.position>self.fps:
            await self.seek(index)
        while self.position<index:
            reader=self.process.stdout
            try:
                header=await reader.readuntil(b'\r\n\r\n')
                size=int(header.lower().split(b'content-length:')[1].splitlines()[0])
                if not 0<size<=12*1024*1024:
                    raise ValueError('invalid frame')
                self.last=await reader.readexactly(size)
            except asyncio.IncompleteReadError:
                if await self.process.wait():
                    raise ValueError('video decode failed')
                return None
            self.position+=1
        return self.last


async def send_seek_audio(ws, source):
    demuxer = auto.SEEK_FORMATS.get(Path(source).suffix.lower())
    if not demuxer:
        return False
    # A PCM WAV has a constant byte stride. Keep the original sample rate,
    # channels and gapless trim, and discard the staging file after delivery.
    limit = 192 * 1024 * 1024
    with TemporaryDirectory(prefix='osu-auto-') as folder:
        target = Path(folder)/'track.wav'
        proc = await asyncio.create_subprocess_exec(
            FFMPEG, '-nostdin', '-loglevel', 'error', '-protocol_whitelist', 'file,pipe',
            '-f', demuxer, '-i', source, '-map', '0:a:0', '-map_metadata', '-1',
            '-c:a', 'pcm_s16le', '-fs', str(limit), str(target),
            stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL,
            creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        try:
            if await asyncio.wait_for(proc.wait(), 20):
                return False
        finally:
            if proc.returncode is None:
                proc.kill()
                await proc.wait()
        if not 128 < target.stat().st_size < limit:
            return False
        with target.open('rb') as stream:
            while chunk := await asyncio.to_thread(stream.read, 1024 * 1024):
                await ws.send_bytes(chunk)
        return True


class Bridge:
    def __init__(self):
        self.mobile=Mobile()
        self.oauth_lock=asyncio.Lock()
        self.storage_error=False
        try:
            self.catalogue=Catalogue(credentials.read())
        except (OSError, ValueError):
            self.catalogue=Catalogue()
            self.storage_error=True
        self.token=secrets.token_hex(24)
        self.last=time.monotonic()
        self.clients=set()
        self.importer=Importer()
        self.collection_lock=asyncio.Lock()
        self.videos,self.covers=assets()
        self.thumb_lock=asyncio.Lock()
        self.modified=INDEX.stat().st_mtime_ns

    async def oauth(self, raw):
        if raw=='status':
            return dict(id=self.catalogue.credentials[0] if self.catalogue.credentials else '',
                        error='无法读取 Windows 凭据，请检查 pywin32 和凭据管理器' if self.storage_error else '')
        async with self.oauth_lock:
            try:
                pair=credentials.parse(json.loads(raw))
                candidate=Catalogue(pair)
                if pair:
                    async with ClientSession(timeout=ClientTimeout(total=15)) as client:
                        await candidate.authorize(client)
                credentials.write(pair)
                self.catalogue=candidate
                self.storage_error=False
                return dict(id=pair[0] if pair else '', message='验证通过，已保存' if pair else '已清除本机凭据')
            except BrowseError as exc:
                return dict(error=str(exc))
            except (ClientError, asyncio.TimeoutError):
                return dict(error='无法连接官网，原配置未变更')
            except OSError:
                return dict(error='无法更新 Windows 凭据，请检查 pywin32 和凭据管理器')
            except (TypeError, KeyError, ValueError, AttributeError):
                return dict(error='请检查 Client ID 和 Client Secret')

    async def socket(self,request):
        if (request.host!=self.host or request.headers.get('Origin') not in ('null','file://',None)
                or not secrets.compare_digest(request.match_info['token'],self.token)):
            raise web.HTTPForbidden()
        ws=web.WebSocketResponse(max_msg_size=4*1024*1024,heartbeat=30)
        await ws.prepare(request)
        self.clients.add(ws)
        frames=None
        try:
            async for msg in ws:
                if msg.type!=WSMsgType.TEXT:
                    break
                if msg.data.startswith('mobile:'):
                    await ws.send_json(await self.mobile.command(msg.data[7:]))
                    continue
                if msg.data in ('collections:auto', 'collections:choose'):
                    if self.collection_lock.locked() or self.importer.busy:
                        await ws.send_json(dict(error='正在读取或更新曲库，请稍后重试。'))
                    else:
                        async with self.collection_lock:
                            result=await asyncio.to_thread(collections_db.preview, msg.data=='collections:choose')
                            await ws.send_json(result)
                    continue
                if msg.data.startswith('auto:'):
                    payload = await asyncio.to_thread(auto.request, msg.data[5:])
                    source = payload.pop('_seekSource', None)
                    if source:
                        try:
                            payload['preciseSeek'] = await send_seek_audio(ws, source)
                        except (OSError, asyncio.TimeoutError):
                            payload['preciseSeek'] = False
                    await ws.send_str(await asyncio.to_thread(json.dumps, payload, ensure_ascii=False))
                    continue
                if msg.data.startswith('imports:'):
                    await ws.send_json(self.importer.command(msg.data[8:]))
                    continue
                if msg.data.startswith('oauth:'):
                    await ws.send_json({'oauth':await self.oauth(msg.data[6:])})
                    continue
                if msg.data.startswith('browse:'):
                    await ws.send_json(await self.catalogue.request(msg.data[7:]))
                    continue
                if msg.data=='idle':
                    if frames:
                        await frames.close()
                        frames=None
                    continue
                if msg.data.startswith(('file:','video:file:','thumb:')):
                    modified=INDEX.stat().st_mtime_ns
                    if self.modified!=modified:
                        self.videos,self.covers=await asyncio.to_thread(assets)
                        self.modified=modified
                if msg.data.startswith('thumb:'):
                    url=msg.data[6:]
                    if url not in self.covers:
                        await ws.send_bytes(b'')
                        continue
                    async with self.thumb_lock:
                        image=await asyncio.to_thread(thumbnail,url)
                    await ws.send_bytes(image)
                    continue
                if msg.data.startswith(('file:', 'video:file:')):
                    if frames:
                        await frames.close()
                    source=msg.data.removeprefix('video:')
                    if source not in self.videos:
                        raise ValueError('unknown video')
                    path=Path(url2pathname(source[5:])).resolve(strict=True)
                    if not library.media_path(path) or path.suffix.lower() not in VIDEO:
                        raise ValueError('invalid video')
                    frames=decoder(path)
                    # Old clients and sparse timestamp-based AVIs retain their 30 Hz clock.
                    if msg.data.startswith('video:'):
                        if isinstance(frames, Frames):
                            frames.fps=await asyncio.to_thread(video_rate,path,path.stat().st_mtime_ns)
                        await ws.send_str('fps:'+str(getattr(frames,'fps',FPS)))
                    continue
                index=int(msg.data)
                if not frames or not 0<=index<=getattr(frames,'fps',FPS)*86400:
                    raise ValueError('invalid time')
                image=await frames.read(index)
                if image:
                    await ws.send_bytes(image)
                else:
                    await ws.send_str('end')
        except (OSError,ValueError,IndexError,asyncio.TimeoutError,asyncio.LimitOverrunError):
            if not ws.closed:
                await ws.send_str('error')
        finally:
            self.clients.discard(ws)
            self.last=time.monotonic()
            if frames:
                await frames.close()
        return ws

    async def start(self):
        app=web.Application()
        async def shutdown(_):
            await self.mobile.stop()
        app.on_shutdown.append(shutdown)
        app.router.add_get('/{token}',self.socket)
        self.runner=web.AppRunner(app,access_log=None)
        await self.runner.setup()
        site=web.TCPSite(self.runner,'127.0.0.1',0)
        await site.start()
        self.host='127.0.0.1:'+str(self.runner.addresses[0][1])
        self.url=f'ws://{self.host}/{self.token}'
        self.rating_warmup = asyncio.create_task(asyncio.to_thread(ratings.database, library.ROOT))


async def main():
    if not library.ensure_index():
        return
    bridge=Bridge()
    await bridge.start()
    config='window.mvDecoder='+json.dumps(bridge.url)
    tmp=CONFIG.with_suffix('.tmp')
    tmp.write_text(config,'ascii')
    tmp.replace(CONFIG)
    try:
        os.startfile(str(BASE/'index.html'))
        while bridge.clients or bridge.importer.busy or time.monotonic()-bridge.last<120:
            await asyncio.sleep(5)
    finally:
        await bridge.runner.cleanup()
        if CONFIG.exists() and CONFIG.read_text('ascii')==config:
            CONFIG.write_text('window.mvDecoder=null','ascii')


if __name__=='__main__':
    asyncio.run(main())
