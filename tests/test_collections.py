import hashlib
import json
from pathlib import Path
import struct
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from backend import collections_db as db, library, paths


def integer(n):
    return struct.pack('<I', n)


def string(value):
    data = value.encode('utf8')
    n = len(data)
    prefix = bytearray([11])
    while n >= 128:
        prefix.append((n & 127) | 128)
        n >>= 7
    return prefix + bytes([n]) + data


class CollectionTests(unittest.TestCase):
    def setUp(self):
        base = Path(self.enterContext(TemporaryDirectory())).resolve()
        root = base / 'Songs'
        self.folder = root / 'set'
        self.folder.mkdir(parents=True)
        self.file = base / 'collection.db'
        self.enterContext(patch.multiple(library, ROOT=root, CACHE=base, INDEX=base/'library.js'))
        self.enterContext(patch.object(paths, 'installations', return_value=[]))
        self.header = integer(20261118) + integer(1)
        self.name = '收藏' * 30

    def test_matching_order_aliases_and_cache(self):
        songs, keys = [], []
        for i in range(3):
            audio = str(i) + '.ogg'
            data = ('[General]\r\nAudioFilename: ' + audio + '\r\n').encode()
            (self.folder / (str(i)+'.osu')).write_bytes(data)
            keys.append(hashlib.md5(data, usedforsecurity=False).hexdigest())
            songs.append(dict(folder='set', id=library.song_id(str(self.folder / audio))))
        songs[2]['versionOf'] = songs[1]['id']
        library.INDEX.write_text('window.osuLibrary=' + json.dumps(dict(songs=songs)), 'utf8')
        self.file.write_bytes(self.header + string(self.name) + integer(4) +
                              b''.join(string(k) for k in [keys[2].upper(), 'f'*32, keys[0], keys[1]]))
        result = db.preview()
        self.assertEqual(result['groups'], [dict(name=self.name, total=4,
                          ids=[songs[1]['id'], songs[0]['id']],
                          details=[dict(position=2, md5='f'*32, reason='notFound')])])
        with patch.object(db, 'index_folder', side_effect=AssertionError):
            self.assertEqual(db.preview(), result)
        with patch.object(paths, 'choose', return_value=self.file):
            self.assertEqual(db.preview(True), result)

    def test_unplayable_set_without_library_rows(self):
        library.INDEX.write_text('window.osuLibrary={"songs":[]}', 'utf8')
        keys = []
        for audio in ['missing.mp3', 'virtual']:
            raw = ('[General]\nAudioFilename: '+audio+'\n[Metadata]\nTitle:Test\nVersion:Hard\n'
                   '[Events]\nSample,100,0,"part.ogg",100\n').encode()
            (self.folder / (audio+'.osu')).write_bytes(raw)
            keys.append(hashlib.md5(raw, usedforsecurity=False).hexdigest())
        self.file.write_bytes(self.header + string('Test') + integer(3) +
                              string(keys[0]) + string(keys[1]) + b'\x00')
        result = db.preview()['groups'][0]
        self.assertEqual(result['ids'], [])
        self.assertEqual([d['reason'] for d in result['details']], ['missingAudio', 'samples', 'empty'])
        self.assertEqual(result['details'][0], dict(position=1, md5=keys[0], reason='missingAudio',
                         title='Test', difficulty='Hard', audio='missing.mp3'))

    def test_empty_invalid_and_cancel(self):
        self.assertIn('error', db.preview())
        with patch.object(paths, 'choose', return_value=None):
            self.assertIn('error', db.preview(True))
        self.file.write_bytes(integer(20261118)+integer(0))
        self.assertEqual(db.preview(), dict(groups=[]))
        for tail in [b'', b'\x0b\xff'*5, string('a')+integer(1)+string('bad'), string('b')+integer(2**31)]:
            self.file.write_bytes(self.header+tail)
            self.assertIn('error', db.preview())
