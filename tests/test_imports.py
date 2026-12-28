import asyncio
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import wave
import zipfile

import aiohttp
from backend import imports, library, video_bridge


class ImportTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.enterContext(patch.object(library.lazer, "locate", return_value=None))
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        base = Path(tmp.name).resolve()
        self.folder = base / 'downloads'
        self.root = base / 'Songs'
        self.folder.mkdir()
        self.root.mkdir()
        self.index = base / 'library.js'
        self.index.write_text('window.osuLibrary={"songs":[]}')
        self.enterContext(patch.multiple(library, ROOT=self.root, ROOT_REAL=self.root,
                                         CACHE=base, INDEX=self.index))
        self.enterContext(patch.object(video_bridge, 'INDEX', self.index))
        self.enterContext(patch.object(imports, 'downloads', return_value=self.folder))
        self.enterContext(patch.object(imports, 'STABILITY_DELAY', .1))

    def package(self, name, number=123, extra=None):
        path = self.folder / name
        data = io.BytesIO()
        with wave.open(data, 'wb') as wav:
            wav.setparams((1, 2, 8000, 0, 'NONE', ''))
            wav.writeframes(b'\0' * 16000)
        with zipfile.ZipFile(path, 'w') as archive:
            archive.writestr('test.osu', f'[General]\nAudioFilename: a.wav\n[Metadata]\nTitle: Test\nBeatmapSetID:{number}\n')
            archive.writestr('a.wav', data.getvalue())
            archive.writestr('unused.exe', 'ignored')
            if extra:
                archive.writestr(extra, 'bad')
        return path

    async def test_click_and_refresh(self):
        original = self.package('first.osz')
        self.package('another.osz', 567)
        self.package('partial.osz.crdownload', 898)
        (self.folder/'bad.osz').write_bytes(b'broken')
        bridge = video_bridge.Bridge()
        await bridge.start()
        self.addAsyncCleanup(bridge.runner.cleanup)
        async with aiohttp.ClientSession() as session, session.ws_connect(bridge.url) as socket:
            async def command(action):
                await socket.send_str('imports:'+action)
                return await socket.receive_json()

            async def wait_done():
                for _ in range(100):
                    await asyncio.sleep(.1)
                    state = await command('status')
                    if not state['busy']:
                        return state
                self.fail(str(state))

            self.assertFalse((await command('status'))['busy'])
            self.assertIsNone(bridge.importer.task)
            self.assertTrue((await command('scan'))['busy'])
            task = bridge.importer.task
            await command('scan')
            self.assertIs(bridge.importer.task, task)
            state = await wait_done()
            self.assertEqual(state['revision'], 1)
            self.assertIn('bad.osz', str(state['log']))
            self.assertEqual(len(list(self.root.iterdir())), 2)
            self.package('duplicate.osz')
            (self.folder/'partial.osz.crdownload').rename(self.folder/'done.osz')
            self.assertFalse((await command('status'))['busy'])
            self.assertEqual(len(list(self.root.iterdir())), 2)
            await command('scan')
            self.assertEqual((await wait_done())['revision'], 2)
            await command('scan')
            self.assertEqual((await wait_done())['revision'], 2)
        data = json.loads(self.index.read_text('utf8').split('=', 1)[1])
        self.assertEqual({row['setId'] for row in data['songs']}, {'123','567','898'})
        self.assertEqual(data['folders'], 3)
        self.assertFalse(original.exists())
        self.assertTrue((self.folder/'duplicate.osz').exists())
        self.assertTrue((self.folder/'bad.osz').exists())
        self.assertFalse((self.root / '123 first' / 'unused.exe').exists())

    async def test_keep_sources(self):
        original = self.package('keep.osz')
        importer = imports.Importer()
        importer.command('scan-keep')
        await importer.task
        self.assertEqual(importer.revision, 1)
        self.assertTrue(original.exists())

    async def test_failed_index_keeps_archive(self):
        original = self.package('failed.osz')
        importer = imports.Importer()
        with patch.object(library, 'scan', side_effect=OSError):
            await importer.run()
        self.assertEqual(importer.revision, 0)
        self.assertTrue(original.exists())

    def test_replaced_and_unindexed_sources_survive(self):
        original = self.package('changed.osz')
        before = imports.stamp(original)
        original.write_bytes(b'new download')
        other = self.package('unindexed.osz')
        packages = [(original, before, 'changed'), (other, imports.stamp(other), 'unindexed')]
        importer = imports.Importer()
        self.assertEqual(importer.remove_sources(packages, {'songs':[{'folder':'changed'}]}), 0)
        self.assertEqual(original.read_bytes(), b'new download')
        self.assertTrue(other.exists())

    def test_reject_unsafe_and_invalid(self):
        for name in ['../escape.txt', r'..\escape.txt', '/test.wav', 'a.mp3:x', 'CON.txt', 'C:/a.wav']:
            with self.subTest(name=name), self.assertRaises(ValueError):
                imports.install(self.package('test.osz', extra=name), set())
        path = self.folder / 'empty.osz'
        with zipfile.ZipFile(path, 'w') as archive:
            archive.writestr('a.osu', '[General]\nAudioFilename: missing.wav')
        with self.assertRaises(ValueError):
            imports.install(path, set())
        self.assertEqual(list(self.root.iterdir()), [])
