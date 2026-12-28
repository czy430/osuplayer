import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from backend import auto, lazer, library, paths
from backend.imports import Importer


class LazerTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        base = Path(self.enterContext(TemporaryDirectory())).resolve()
        self.root = base/'Songs'
        self.data = base/'lazer-data'
        self.cache = base/'cache'
        for folder in (self.root, self.data, self.cache):
            folder.mkdir()
        (self.data/'client.realm').touch()
        self.enterContext(patch.multiple(library, ROOT=self.root, ROOT_REAL=self.root,
                                         CACHE=self.cache, INDEX=self.cache/'library.js'))
        self.enterContext(patch.object(paths, 'CONFIG', self.cache/'paths.json'))
        self.enterContext(patch.object(library, 'index_durations'))
        self.enterContext(patch.object(paths, 'downloads', return_value=base))
        self.detect = self.enterContext(patch.object(lazer, 'detect', return_value=base/'missing'))
        self.enterContext(patch.object(paths, 'installations', return_value=[]))
        self.entries = []
        chart = b'[General]\nAudioFilename: audio.ogg\n[Metadata]\nTitle: Test\nBeatmapSetID:123\n[HitObjects]\n64,64,500,1,0\n'
        for name, data in [('test.osu', chart), ('audio.ogg', b'OggS'), ('img/a.png', b'png')]:
            token = hashlib.sha256(data).hexdigest()
            source = self.data/'files'/token[0]/token[:2]/token
            source.parent.mkdir(parents=True, exist_ok=True)
            source.write_bytes(data)
            self.entries.append((token, name))
            if name == 'audio.ogg':
                self.audio = source
        self.entries.append((token, '../../bad.png'))
        self.read = self.enterContext(patch.object(lazer, 'read_sets',
            return_value=[('a'*32, '123', self.entries)]))

    async def test_explicit_selection_and_rollback(self):
        player = Importer()
        await player.rebuild()
        self.assertEqual(player.command('status')['lazer'], '')
        self.read.assert_not_called()
        with patch.object(paths, 'choose', return_value=None):
            await player.change_folder('lazer')
        self.assertIsNone(library.lazer_source())
        with patch.object(paths, 'choose', return_value=self.data):
            await player.change_folder('lazer')
        self.assertEqual(Importer().source, self.data)
        before = library.INDEX.read_bytes()
        row = json.loads(before.decode().removeprefix('window.osuLibrary='))['songs'][0]
        self.assertTrue(row['lazer'])
        folder = self.cache/'lazer'/row['folder']
        self.assertTrue((folder/'audio.ogg').samefile(self.audio))
        self.assertFalse((self.cache/'bad.png').exists())
        self.assertEqual(next(auto.difficulty_files(row))[0]['key'], 'test.osu')
        self.read.side_effect = lazer.LazerError('busy')
        await player.rebuild()
        self.assertEqual(library.INDEX.read_bytes(), before)
        (self.data/'client.realm').unlink()
        await player.rebuild()
        self.assertIsNone(Importer().source)
        self.assertFalse(folder.exists())
        self.assertEqual(self.audio.read_bytes(), b'OggS')

    async def test_lazer_only_no_stable_prompt(self):
        library.set_root(None)
        self.detect.return_value = self.data
        with patch.object(paths, 'choose', side_effect=AssertionError):
            self.assertTrue(library.ensure_index())
            self.assertTrue(library.ensure_index())
        self.read.assert_called_once()
        player = Importer()
        state = player.command('status')
        self.assertEqual(state['songs'], '')
        self.assertEqual(state['lazer'], str(self.data))
        row = json.loads(library.INDEX.read_text('utf8').split('=', 1)[1])['songs'][0]
        maps = auto.request(json.dumps(dict(action='list', folder=row['folder'], id=row['id'])))
        self.assertEqual(maps['maps'][0]['key'], 'test.osu')
        await player.run()
        self.assertIn('.osz', player.status)
        self.assertIsNone(paths.songs())

    def test_stable_only_then_both(self):
        folder = self.root/'stable'
        folder.mkdir()
        (folder/'song.osu').write_text('[General]\nAudioFilename:a.wav\n[Metadata]\nBeatmapSetID:123')
        (folder/'a.wav').touch()
        library.scan(lambda *_: None)
        self.read.assert_not_called()
        self.detect.return_value = self.data
        result = library.scan(lambda *_: None)
        self.assertEqual(result['lazerSongs'], 0)
        self.assertEqual([r['folder'] for r in result['songs']], ['stable'])
        self.read.return_value.append(('b'*32, '456', self.entries))
        result = library.scan(lambda *_: None)
        self.assertEqual(result['lazerSongs'], 1)
        self.assertEqual(len(result['songs']), 2)
        self.assertTrue(result['songs'][1]['lazer'])

    def test_previous_custom_folder_is_preserved(self):
        paths.save(self.root, self.cache)
        library.scan(lambda *_: None, source=self.data)
        with patch.object(paths, 'choose', side_effect=AssertionError):
            self.assertTrue(library.ensure_index())
        self.assertEqual(paths.read()['lazer'], self.data)
        self.read.assert_called_once()

    def test_custom_lazer_first_run(self):
        library.set_root(None)
        with patch.object(paths, 'choose', return_value=self.data):
            self.assertTrue(library.ensure_index())
        self.assertEqual(paths.read()['lazer'], self.data)
        self.assertIsNone(paths.songs())
        self.assertTrue(library.index_matches())
        self.assertEqual(self.read.call_count, 1)
