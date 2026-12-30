import os
import json
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from backend import library, paths
from backend.imports import Importer


class DirectoryTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.enterContext(patch.object(library.lazer, 'locate', return_value=None))
        self.enterContext(patch.object(paths, 'installations', return_value=[]))
        tmp = self.enterContext(TemporaryDirectory())
        self.base = Path(tmp).resolve()
        self.root = self.base / 'Songs'
        self.folder = self.base / 'Downloads'
        self.root.mkdir()
        self.folder.mkdir()
        self.enterContext(patch.object(paths, 'CONFIG', self.base/'paths.json'))
        self.enterContext(patch.multiple(library, ROOT=self.root, ROOT_REAL=self.root,
                                        CACHE=self.base, INDEX=self.base/'library.js'))

    def test_cached_copies_preserve_ids_and_distinct_charts(self):
        rows = []
        for name, chart, audio in [('a & b', b'chart', b'song'), ('a _ b', b'chart', b'song'),
                                   ('edited', b'other', b'song'), ('mix', b'chart', b'mix'),
                                   ('lazer', b'chart', b'song')]:
            folder = (self.base/'lazer' if name == 'lazer' else self.root)/name
            folder.mkdir(parents=True)
            (folder/'chart.osu').write_bytes(chart)
            (folder/'song.mp3').write_bytes(audio)
            rows.append(dict(id=name, folder=name, audio=(folder/'song.mp3').as_uri(),
                             Artist='Band', Title='Practice', versions=['Easy'],
                             group=name, lazer=name=='lazer'))
        old = dict(root=str(self.root), schema=2, songs=rows, maps=5, errors=0)
        library.INDEX.write_text('window.osuLibrary='+json.dumps(old), 'utf8')
        library.upgrade_copies()
        data = json.loads(library.INDEX.read_text('utf8').split('=',1)[1])
        self.assertEqual([r['id'] for r in data['songs']], [r['id'] for r in rows])
        self.assertEqual([r.get('copyOf') for r in data['songs']], [None,'a & b',None,None,'a & b'])
        self.assertEqual(data['songs'][-1]['versionOf'], 'a & b')
        with patch.object(library, 'mark_copies', side_effect=AssertionError):
            library.upgrade_copies()

    def test_stable_custom_beatmap_directory(self):
        (self.base/'osu!.exe').touch()
        custom = self.base / '其他谱面'
        custom.mkdir()
        (self.base/'osu!.test.cfg').write_text('BeatmapDirectory = 其他谱面', encoding='utf8')
        with patch.dict(os.environ, USERNAME='test'), patch.object(paths, 'installations', return_value=[self.base]):
            self.assertEqual(paths.songs(), custom)

    def test_choosers_do_not_inherit_desktop_shutdown_pipe(self):
        with patch.object(subprocess, 'run') as run:
            run.return_value.stdout = b''
            for kind in ('songs', 'lazer', 'library', 'downloads', 'skin', 'collection'):
                with self.subTest(kind=kind):
                    self.assertIsNone(paths.choose(kind, self.root))
                    self.assertEqual(run.call_args.kwargs['stdin'], subprocess.DEVNULL)
                    self.assertEqual(run.call_args.kwargs['stdout'], subprocess.PIPE)

    def test_first_run_and_cancel(self):
        with patch.object(paths, 'installations', return_value=[]):
            self.assertIsNone(paths.songs())
        library.ROOT = None
        with patch.object(paths, 'choose', return_value=None):
            self.assertFalse(library.prepare())
            self.assertFalse(paths.CONFIG.exists())
        with patch.object(paths, 'choose', return_value=self.root), patch.object(paths, 'downloads',return_value=self.folder):
            self.assertTrue(library.prepare())
        self.assertEqual(paths.songs(), self.root)
        self.assertEqual(paths.downloads(), self.folder)

    def test_startup_builds_once_and_recovers_missing_index(self):
        with patch.object(paths, 'downloads', return_value=self.folder), \
                patch.object(library, 'scan', wraps=library.scan) as scan:
            self.assertTrue(library.ensure_index())
            self.assertTrue(library.index_matches())
            self.assertEqual(scan.call_count, 1)
            self.assertTrue(library.ensure_index())
            self.assertEqual(scan.call_count, 1)
            library.INDEX.unlink()
            self.assertTrue(library.ensure_index())
            self.assertEqual(scan.call_count, 2)

    def test_initial_scan_progress_and_cached_start(self):
        paths.save(self.root, self.folder)
        folder = self.root/'123 test'
        folder.mkdir()
        (folder/'a.wav').touch()
        (folder/'a.osu').write_text('[General]\nAudioFilename:a.wav\n')
        updates = []
        with patch.object(library.shutil, 'which', return_value=None):
            self.assertTrue(library.ensure_index(lambda *event: updates.append(event)))
        self.assertEqual(updates, [('maps', 0, 1), ('maps', 1, 1), ('versions', 1, 1),
                                   ('duration', 0, 1), ('duration', 1, 1), ('save', 1, 1)])
        updates.clear()
        self.assertTrue(library.ensure_index(lambda *event: updates.append(event)))
        self.assertEqual(updates, [('cached', 0, 0)])

    def test_missing_copy_rebuilds_once_and_retains_old_id(self):
        paths.save(self.root, self.folder)
        self.enterContext(patch.object(library, 'index_durations'))
        for name in ('a & b', 'a _ b'):
            folder = self.root/name
            folder.mkdir()
            (folder/'chart.osu').write_text('[General]\nAudioFilename:a #1.wav\n')
            (folder/'a #1.wav').write_bytes(b'audio')
        first, copy = library.scan(lambda *_: None)['songs']
        self.assertEqual(copy['copyOf'], first['id'])
        for removed, kept in [(copy, first), (first, copy)]:
            audio = self.root/removed['folder']/'a #1.wav'
            audio.unlink()
            self.assertFalse(library.index_matches())
            self.assertTrue(library.ensure_index())
            self.assertTrue(library.index_matches())
            rows = json.loads(library.INDEX.read_text('utf8').removeprefix('window.osuLibrary='))['songs']
            self.assertEqual([s['id'] for s in rows], [kept['id']])
            self.assertEqual(rows[0]['formerCopies'], [removed['id']])
            self.assertNotIn('versionOf', rows[0])
            self.assertEqual(library.scan(lambda *_: None)['songs'][0]['formerCopies'], [removed['id']])
            audio.write_bytes(b'audio')
            rows = library.scan(lambda *_: None)['songs']
            self.assertFalse(any('formerCopies' in s for s in rows))

    def test_audio_removed_during_scan(self):
        folder = self.root/'changed'
        folder.mkdir()
        (folder/'chart.osu').write_text('[General]\nAudioFilename:a.wav\n')
        audio = folder/'a.wav'
        audio.touch()
        with patch.object(library, 'index_durations', side_effect=lambda *_: audio.unlink(missing_ok=True)) as probe:
            result = library.scan(lambda *_: None)
        self.assertEqual(probe.call_count, 2)
        self.assertEqual(result['songs'], [])
        self.assertEqual(result['errors'], 1)
        self.assertTrue(library.index_matches())

    def test_unstable_scan_preserves_previous_index(self):
        folder = self.root/'changing'
        folder.mkdir()
        (folder/'chart.osu').write_text('[General]\nAudioFilename:a.wav\n')
        (folder/'a.wav').touch()
        self.enterContext(patch.object(library, 'index_durations'))
        library.scan(lambda *_: None)
        original = library.INDEX.read_bytes()
        with patch.object(library, 'audio_exists', return_value=False) as check:
            with self.assertRaises(FileNotFoundError):
                library.scan(lambda *_: None)
        self.assertEqual(check.call_count, 2)
        self.assertEqual(library.INDEX.read_bytes(), original)
        self.assertFalse(library.INDEX.with_suffix('.tmp').exists())

    async def test_manual_rebuild(self):
        paths.save(self.root, self.folder)
        importer = Importer()
        folder = self.root/'123 example'
        folder.mkdir()
        chart = folder/'example.osu'
        chart.write_text('[General]\nAudioFilename: missing.wav\n', encoding='utf8')
        with patch('backend.imports.snapshot', side_effect=AssertionError) as snapshot:
            self.assertTrue(importer.command('rebuild')['busy'])
            task = importer.task
            importer.command('rebuild')
            self.assertIs(task, importer.task)
            await task
            self.assertEqual(importer.revision, 1)
            self.assertIn('"maps": 1',library.INDEX.read_text('utf8'))
            chart.unlink()
            importer.command('rebuild')
            await importer.task
            self.assertEqual(importer.revision, 2)
            self.assertIn('"maps": 0',library.INDEX.read_text('utf8'))
            snapshot.assert_not_called()
        with patch.object(library,'scan',side_effect=OSError):
            importer.command('rebuild')
            await importer.task
            self.assertEqual(importer.revision, 2)
            self.assertIn('失败',importer.status)

    async def test_switch_and_rollback(self):
        paths.save(self.root, self.folder)
        importer = Importer()
        new = self.base / 'new'
        new.mkdir()
        with patch.object(paths,'choose',return_value=new):
            importer.command('downloads')
            await importer.task
            self.assertEqual(Importer().folder, new)
            self.assertEqual(importer.revision, 0)
            with patch.object(library,'scan',side_effect=OSError):
                importer.command('songs')
                await importer.task
            self.assertEqual(paths.songs(), self.root)
            self.assertEqual(library.ROOT_REAL, self.root)
            importer.command('songs')
            await importer.task
            self.assertEqual(paths.songs(), new)
            self.assertEqual(library.ROOT_REAL, new)
            self.assertTrue(library.index_matches())
            self.assertEqual(importer.revision, 1)
        with patch.object(paths,'choose',return_value=None):
            importer.command('songs')
            await importer.task
        self.assertEqual(paths.songs(), new)
        self.assertEqual(importer.revision, 1)
