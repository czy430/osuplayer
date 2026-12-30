import asyncio
import hashlib
import json
from pathlib import Path
import secrets
import socket
import ssl
import tempfile
import unittest
from unittest.mock import patch

import aiohttp

from backend import library, mv_index, mobile, mobile_service


class MobileTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name).resolve()
        folder = root / 'songs' / 'test'
        folder.mkdir(parents=True)
        cache = root / 'cache'
        cache.mkdir()
        audio = folder / 'song.mp3'
        audio.write_bytes(bytes(range(128)))
        (folder/'img.jpg').write_bytes(b'jpeg')
        (folder/'video.mp4').write_bytes(b'video')
        events = b'Video,100,"video.mp4"\nSprite,Foreground,Centre,"img.jpg",320,240\n F,0,0,1000,0,1\n'
        (folder/'map.osu').write_bytes(b'[General]\nAudioFilename:song.mp3\n[Metadata]\nVersion:Normal\nCreator:Tester\nBeatmapSetID:2665984\n'
            b'[Events]\n'+events+b'[HitObjects]\n256,192,1000,1,0,0:0:0:0:\n')
        self.enterContext(patch.multiple(library, ROOT=folder.parent, ROOT_REAL=folder.parent,
                                          CACHE=cache, INDEX=cache/'library.js'))
        self.enterContext(patch.object(mv_index, 'DIR', cache))
        self.enterContext(patch('backend.auto.skin_layers',return_value=[]))
        self.enterContext(patch('backend.auto.skin', return_value=(None, False)))
        self.enterContext(patch('backend.ratings.database', return_value={}))
        mv = mv_index.visuals({b'events':events}, lambda n,e: str(folder/n))
        mv['base'] = folder.as_uri()+'/'
        self.id = library.song_id(str(audio))
        row = dict(id=self.id, folder='test', audio=audio.as_uri(), Title='测试', hasStandard=True, mv=[mv],
                   bpm={'main':155}, versions=['Normal'], Tags='piano', Source='demo', setId=2665984)
        library.INDEX.write_text('window.osuLibrary='+json.dumps(dict(songs=[row])), 'utf8')
        self.server = mobile.Mobile()
        self.addAsyncCleanup(self.server.stop)
        with socket.socket() as sock:
            sock.bind(('127.0.0.1',0))
            self.port = sock.getsockname()[1]
        self.url = 'https://127.0.0.1:'+str(self.port)
        self.token = secrets.token_hex(32)
        self.auth = {'Authorization':'Bearer '+self.token}
        state = await self.command('start', host='127.0.0.1', port=self.port)
        self.assertTrue(state.get('active'), state)
        pem = (cache/'mobile'/'identity.pem').read_text().split('-----END CERTIFICATE-----')[0]+'-----END CERTIFICATE-----'
        digest = hashlib.sha256(ssl.PEM_cert_to_DER_cert(pem)).digest()
        self.assertEqual(state['pin'],digest.hex()[:16])
        self.client = aiohttp.ClientSession(connector=aiohttp.TCPConnector(ssl=aiohttp.Fingerprint(digest)))
        self.addAsyncCleanup(self.client.close)

    async def command(self, action, **kw):
        return await self.server.command(json.dumps(dict(action=action, **kw)))

    async def test_playlist_snapshot(self):
        url = self.url+'/playlists'
        self.assertEqual((await self.client.get(url)).status, 401)
        await self.approve()
        await self.command('playlists', playlists=[dict(name='测试', ids=['missing', self.id])])
        self.assertEqual(await (await self.client.get(url, headers=self.auth)).json(),
                         [dict(name='测试', ids=[self.id])])
        await self.command('playlists', playlists=[])
        self.assertEqual(await (await self.client.get(url, headers=self.auth)).json(), [])

    async def approve(self):
        req = await self.client.post(self.url+'/pair?name=test', headers=self.auth)
        self.assertEqual(req.status,202)
        self.key = hashlib.sha256(self.token.encode()).hexdigest()[:16]
        self.assertEqual((await self.command('status'))['pending'][0]['id'],self.key)
        await self.command('approve',id=self.key)
        self.assertNotIn(self.token,self.server.config.read_text())

    async def test_lifecycle(self):
        url = self.url+'/library'
        self.assertEqual((await self.client.get(url)).status,401)
        self.assertEqual((await self.client.get(url,headers=self.auth)).status,401)
        await self.approve()
        self.assertEqual((await self.client.head(url,headers=self.auth)).status,200)
        self.assertEqual((await self.client.get(self.url+'/imports',headers=self.auth)).status,404)
        payload = await (await self.client.get(url,headers=self.auth)).text()
        self.assertNotIn('file:',payload)
        item, = json.loads(payload)
        self.assertEqual([item[k] for k in ('folder','bpm','versions','Tags','Source','setId','hasMV')],
                         ['test',155,['Normal'],'piano','demo',2665984,True])
        await self.command('stop')
        with self.assertRaises(aiohttp.ClientError):
            await self.client.get(url,headers=self.auth)
        await self.command('start',host='127.0.0.1',port=self.port)
        self.assertEqual((await self.client.get(url,headers=self.auth)).status,200)
        await self.command('revoke',id=self.key)
        self.assertEqual((await self.client.get(url,headers=self.auth)).status,401)

    async def test_media(self):
        await self.approve()
        base = self.url+'/song/'+self.id+'/'
        info = await (await self.client.get(base+'mapper',headers=self.auth)).json()
        self.assertEqual(info, {'Creator':'Tester','setId':2665984})
        head = await self.client.head(base+'audio',headers=self.auth)
        self.assertEqual(head.content_length,128)
        part = await self.client.get(base+'audio',headers={**self.auth,'Range':'bytes=31-63'})
        self.assertEqual(part.status,206)
        self.assertEqual(await part.read(),bytes(range(31,64)))
        async def get(path):
            return await self.client.get(self.url+path,headers=self.auth)
        visual = await (await self.client.get(base+'cinema',headers=self.auth)).json()
        self.assertIn('Sprite',await (await get(visual['sb'][0])).text())
        self.assertEqual(await (await get(visual['video'])).read(),b'video')
        url = self.url+visual['video']
        for span, expected in [('1-2', b'id'), ('3-', b'eo'), ('-3', b'deo'), ('0-9', b'video')]:
            response = await self.client.get(url,headers={**self.auth,'Range':'bytes='+span})
            self.assertEqual(response.status,206)
            self.assertEqual(await response.read(),expected)
        self.assertEqual((await self.client.head(url,headers=self.auth)).content_length,5)
        invalid = await self.client.get(url,headers={**self.auth,'Range':'bytes=6-'})
        self.assertEqual(invalid.status,416)
        self.assertEqual(await (await get(visual['base']+'img.jpg')).read(),b'jpeg')
        self.assertEqual((await get(visual['base']+'map.osu')).status,404)
        maps = await (await self.client.get(base+'list',headers=self.auth)).json()
        self.assertEqual(maps['maps'][0]['name'],'Normal')
        profile = dict(cs=4, ar=9, hp=5, od=7, mods=dict(hidden=True, rate=1.5))
        with patch('backend.ratings.local', return_value={'stars': 5.75}) as calc:
            res = await self.client.get(base+'modStars',headers=self.auth,
                                        params={'profiles':json.dumps({'map.osu':profile})})
            self.assertEqual(await res.json(), {'stars':{'map.osu':5.75}})
            self.assertEqual(calc.call_args.args[2][:6],(1.5,4,9,5,7,True))
        self.assertEqual((await self.client.get(base+'modStars?profiles=null',headers=self.auth)).status,400)
        data = await (await self.client.get(base+'play?key=map.osu',headers=self.auth)).json()
        self.assertEqual(data['objects'][0]['t'],1000)
        self.assertNotIn('file:',json.dumps(data))

    async def test_login_worker_lifecycle(self):
        await self.approve()
        await self.server.stop()
        controller = mobile_service.Controller()
        service = mobile_service.Worker()
        lists = [dict(name='saved', ids=[self.id])]
        mobile_service.write_json(service.snapshot, lists)
        registered = True

        def registration(enable=None):
            nonlocal registered
            if enable is not None:
                registered = enable
            return registered

        with patch.object(mobile_service, 'registration', registration):
            task = asyncio.create_task(service.run())
            try:
                async with asyncio.timeout(5):
                    while not service.server.runner:
                        await asyncio.sleep(.02)
                self.assertTrue((await controller.command('{"action":"status"}'))['background'])
                await controller.stop()  # Desktop exits. Paired phone still works.
                async def phone(path):
                    return await self.client.get(self.url+path, headers=self.auth)
                self.assertEqual(await (await phone('/playlists')).json(), lists)
                self.assertEqual((await phone('/song/'+self.id+'/audio')).status, 200)
                self.assertEqual((await self.client.get(self.url+'/library')).status, 401)
                port = json.loads(service.endpoint.read_text('utf8'))['port']
                async with aiohttp.ClientSession() as local:
                    url = f'http://127.0.0.1:{port}/control'
                    self.assertEqual((await local.post(url)).status, 403)
                    headers = {'Origin':'null','Authorization':'Bearer '+service.secret}
                    self.assertEqual((await local.post(url, headers=headers)).status, 403)
                await controller.command('{"action":"playlists","playlists":[]}')
                self.assertEqual(json.loads(service.snapshot.read_text('utf8')), [])
                self.assertEqual(await (await phone('/playlists')).json(), [])
                await controller.command(json.dumps(dict(action='revoke', id=self.key)))
                self.assertEqual((await phone('/library')).status, 401)
                state = await controller.command('{"action":"stop"}')
                self.assertFalse(state['active'] or state['background'] or registered)
                await asyncio.wait_for(task, 5)
                self.assertFalse(service.endpoint.exists())
            finally:
                service.exit.set()
                await task

    async def test_login_worker_retries_bind_and_reloads_catalog(self):
        await self.approve()
        await self.server.stop()
        worker = mobile_service.Worker()
        self.addAsyncCleanup(worker.server.stop)
        with patch.object(worker.server, 'start', side_effect=OSError('VPN not ready')):
            await worker.refresh()
        self.assertIsNone(worker.server.runner)
        await worker.refresh()
        self.assertTrue(worker.server.runner)
        self.assertEqual(worker.server.host, '127.0.0.1')
        self.assertEqual(worker.server.port, self.port)
        library.INDEX.write_text('window.osuLibrary={"songs":[]}', 'utf8')
        worker.modified = -1
        with patch.object(mobile_service.paths, 'songs', return_value=library.ROOT):
            await worker.refresh()
        self.assertEqual(await (await self.client.get(self.url+'/library',headers=self.auth)).json(), [])

    async def test_registration_failure_and_unreachable_worker(self):
        await self.server.stop()
        controller = mobile_service.Controller()
        self.addAsyncCleanup(controller.stop)
        with patch.object(mobile_service, 'registration', side_effect=[False, OSError('access denied')]):
            state = await controller.command(json.dumps(dict(action='background',host='127.0.0.1',port=self.port)))
        self.assertTrue(state['warning'])
        self.assertFalse(state['active'] or state['background'])
        with patch.object(mobile_service, 'registration', return_value=True), \
                patch.object(controller, 'connect', side_effect=OSError('unavailable')):
            state = await controller.command('{"action":"status"}')
        self.assertTrue(state['background'])
        self.assertFalse(state['active'])
