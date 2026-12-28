import hashlib
import struct
import unittest
from unittest.mock import patch

from backend import ratings


class RatingTests(unittest.TestCase):
    def test_native_unmodified_only(self):
        for version, kind, fmt in [(20250106, 13, 'd'), (20250107, 12, 'f')]:
            data = struct.pack('<i13xBi', version, 0, 1)
            data += bytes(7) + b'\x0b\x20' + b'a'*32 + bytes(40)
            for mode in range(4):
                data += struct.pack('<i', 2)
                for mods in (64, 0):
                    data += struct.pack('<BiB'+fmt, 8, mods, kind, 1.25+mode+mods)
            data += bytes(38) + b'\x03' + bytes(34)
            self.assertEqual(ratings.parse(data), {b'a'*32:4.25})

    def test_priority(self):
        raw = b'osu file format v14\n[General]\nMode:0\n[HitObjects]\n64,64,1000,1,0\n'
        checksum = hashlib.md5(raw, usedforsecurity=False).hexdigest().encode()
        with patch.dict('sys.modules', rosu_pp_py=None):
            self.assertEqual(ratings.local(raw, {checksum:4.5})['stars'], 4.5)
            self.assertEqual(ratings.local(raw, {}), {})
        try:
            import rosu_pp_py
        except ImportError:
            self.skipTest('optional rosu-pp-py missing')
        for mode in range(4):
            chart=raw.replace(b'Mode:0',f'Mode:{mode}'.encode())
            self.assertEqual(ratings.local(chart,{})['starSource'],'本地计算')
