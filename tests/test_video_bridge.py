import asyncio
from pathlib import Path
import unittest
from urllib.request import url2pathname
from unittest.mock import patch

import aiohttp
from backend.video_bridge import Bridge, catalog, decoder


class TestVideoBridge(unittest.IsolatedAsyncioTestCase):
    async def test_negotiated_rate_and_seek(self):
        bridge = Bridge()
        await bridge.start()
        self.addAsyncCleanup(bridge.runner.cleanup)
        video = next(v for v in sorted(bridge.videos) if v.lower().endswith('.flv'))
        async with aiohttp.ClientSession() as session:
            async with session.ws_connect(bridge.url, origin='null') as ws:
                with patch('backend.video_bridge.video_rate', return_value=60):
                    await ws.send_str('video:'+video)
                    self.assertEqual(await ws.receive_str(), 'fps:60')
                for frame in (0, 1, 150, 10):
                    await ws.send_str(str(frame))
                    self.assertTrue((await ws.receive_bytes()).startswith(b'\xff\xd8'))

    async def test_thumbnail_channel(self):
        import cv2
        import numpy as np
        bridge=Bridge()
        await bridge.start()
        self.addAsyncCleanup(bridge.runner.cleanup)
        cover=next(url for url in bridge.covers if '2263958%20' in url)
        async with aiohttp.ClientSession() as session:
            async with session.ws_connect(bridge.url,origin='null') as ws:
                await ws.send_str('thumb:file:///unlisted.jpg')
                self.assertEqual(await ws.receive_bytes(),b'')
                await ws.send_str('thumb:'+cover)
                data=await ws.receive_bytes()
                image=cv2.imdecode(np.frombuffer(data,np.uint8),cv2.IMREAD_COLOR)
                self.assertLessEqual(image.shape[0],128)
                self.assertLessEqual(image.shape[1],192)
                await ws.send_str('thumb:'+cover)
                self.assertEqual(await ws.receive_bytes(),data)

    async def test_stream_and_seek(self):
        bridge=Bridge()
        await bridge.start()
        self.addAsyncCleanup(bridge.runner.cleanup)
        async with aiohttp.ClientSession() as session:
            for ext in ('.avi','.flv','.m4v'):
                video=next(v for v in sorted(bridge.videos) if v.lower().endswith(ext))
                async with session.ws_connect(bridge.url,origin='null') as ws:
                    await ws.send_str(video)
                    for n in [0,1,2,300,301,15]:
                        await ws.send_str(str(n))
                        msg=await ws.receive(timeout=10)
                        self.assertEqual(msg.type,aiohttp.WSMsgType.BINARY)
                        self.assertTrue(msg.data.startswith(b'\xff\xd8') and msg.data.endswith(b'\xff\xd9'))
            async with session.ws_connect(bridge.url,origin='null') as ws:
                await ws.send_str('file:///unlisted.avi')
                self.assertEqual((await ws.receive()).data,'error')
            with self.assertRaises(aiohttp.WSServerHandshakeError):
                await session.ws_connect(bridge.url,origin='https://example.org')

    async def test_sparse(self):
        paths=[Path(url2pathname(v[5:])) for v in catalog() if '2210371%20' in v or '2619714%20' in v]
        for path in paths:
            f=decoder(path)
            try:
                for i in (0,1,300,360,45):
                    self.assertTrue(await f.read(i))
                    self.assertLess(abs(f.timestamp-i),2)
            finally:
                await f.close()


async def check_library():
    pool=asyncio.Semaphore(3)
    async def check(uri):
        async with pool:
            stream=decoder(Path(url2pathname(uri[5:])))
            try:
                image=await stream.read(0)
                if not image or not image.startswith(b'\xff\xd8'):
                    return uri
            except Exception as exc:
                return (uri,repr(exc))
            finally:
                await stream.close()
    tasks=[check(u) for u in catalog() if u.lower().endswith(('.avi','.flv','.m4v'))]
    errors=list(filter(bool,await asyncio.gather(*tasks)))
    print(len(tasks),'checked,',len(errors),'failures')
    assert not errors,ascii(errors[:8])


if __name__=='__main__':
    asyncio.run(check_library())
