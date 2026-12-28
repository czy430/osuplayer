import base64
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from backend import auto, library, paths


class AutoTests(unittest.TestCase):
    def setUp(self):
        self.home = Path(self.enterContext(TemporaryDirectory())).resolve()
        root = self.home/'Songs'
        self.folder = root/'sample'
        self.folder.mkdir(parents=True)
        self.enterContext(patch.multiple(library, ROOT=root, ROOT_REAL=root))
        self.enterContext(patch.object(auto, 'SKIN_FILE', self.home/'skin.txt'))
        self.enterContext(patch.object(paths, 'installations', return_value=[]))
        self.enterContext(patch.dict(os.environ, USERNAME='example'))
        (self.home/'osu!.example.cfg').write_text('Skin = Current', 'utf8')
        self.current = self.home/'Skins'/'Current'
        self.default = self.home/'Skins'/'Default'
        self.extra = self.home/'Skins'/'Custom'
        for folder in (self.current, self.default, self.extra):
            folder.mkdir(parents=True)
        audio = self.folder/'a.mp3'
        audio.write_bytes(b'test')
        self.track = dict(id=library.song_id(str(audio)), folder='sample')
        for mode in range(4):
            (self.folder/f'{mode}.osu').write_text(f"""osu file format v14
[General]
Mode:{mode}
AudioFilename: a.mp3
[Metadata]
Version: Test {mode}
BeatmapID:{mode+100}
BeatmapSetID:123
[Difficulty]
CircleSize:4
SliderMultiplier:1
[TimingPoints]
0,500,4,1,1,70,1,0
500,-50,4,1,1,80,0,0
[HitObjects]
64,32,250,1,0,0:0:0:0:
120,120,1000,2,2,L|320:120,2,200
100,100,2400,8,0,3500
256,130,4000,128,0,4500:0:0:0:0:
""", 'utf8')

    def request(self, action='play', key='0.osu', **options):
        return auto.request(json.dumps({**self.track, 'action':action, 'key':key, **options}))

    def test_mod_preview_uses_playable_difficulty(self):
        chart = self.folder/'0.osu'
        chart.write_text(chart.read_text('utf8').replace('CircleSize:4',
                         'CircleSize:0\nHPDrainRate:6\nOverallDifficulty:8.5'), 'utf8')
        for data in (self.request('list')['maps'][0], self.request()):
            self.assertEqual((data['cs'], data['ar'], data['hp'], data['od']), (0, 8.5, 6, 8.5))

    def test_mod_stars_match_selected_standard_chart(self):
        try:
            import rosu_pp_py as pp
        except ImportError:
            self.skipTest('optional rosu-pp-py missing')
        profile = dict(cs=5.2, ar=7, hp=7, od=7, mods=dict(rate=1.5, flipY=True))
        profiles = dict.fromkeys(['0.osu', '1.osu', '../bad.osu'], profile)
        raw = (self.folder/'0.osu').read_bytes()
        beatmap = pp.Beatmap(bytes=raw)
        for speed in (1.5, 1.25, 1.5):
            profile['mods']['rate'] = speed
            stars = self.request('modStars', profiles=profiles)['stars']
            self.assertEqual(list(stars), ['0.osu'])
            expected = pp.Difficulty(mods='HRDT', clock_rate=speed).calculate(beatmap)
            self.assertAlmostEqual(stars['0.osu'], expected.stars, places=5)
        self.assertEqual(self.request('modStars', profiles=profiles, id='wrong')['stars'], {})
        profile['cs'] = 20
        self.assertIn('error', self.request('modStars', profiles=profiles))

    def test_standard_only_and_timing(self):
        self.assertEqual([m['key'] for m in self.request('list')['maps']], ['0.osu'])
        for mode in (1, 2, 3):
            self.assertIn('error', self.request(key=f'{mode}.osu'))
        self.assertEqual(self.request()['beatmapId'], 100)
        self.assertEqual(self.request()['setId'], 123)
        notes = self.request()['objects']
        self.assertEqual([n['end'] for n in notes], [250, 2000, 3500])
        self.assertEqual(notes[1]['tickDistance'], 200)
        self.assertEqual(notes[0]['hits'][0][0], 70)
        self.assertEqual(notes[1]['hits'][0][0], 80)
        self.assertIn('error', self.request(folder='..'))
        self.assertIn('error', self.request(id='wrong'))
        self.assertIn('error', self.request(key='../1.osu'))

    def test_standard_availability_per_audio_and_legacy_maps(self):
        rows, _, _ = library.scan_set(self.folder)
        self.assertTrue(rows[0]['hasStandard'])
        path = self.folder/'0.osu'
        (self.folder/'second.mp3').write_bytes(b'second')
        path.write_text(path.read_text().replace('a.mp3', 'second.mp3').replace('Mode:0\n', ''))
        rows, _, _ = library.scan_set(self.folder)
        flags = {Path(row['audio']).name: bool(row.get('hasStandard')) for row in rows}
        self.assertEqual(flags, {'a.mp3': False, 'second.mp3': True})
        self.assertEqual(self.request('list')['maps'], [])
        self.assertEqual(len(self.request('list', id=library.song_id(str(self.folder/'second.mp3')))['maps']), 1)
        path.unlink()
        rows, _, _ = library.scan_set(self.folder)
        self.assertEqual(len(rows), 1)
        self.assertFalse(rows[0].get('hasStandard'))

    def test_background_uses_selected_difficulty_and_independent_switches(self):
        self.enterContext(patch.object(auto.mv_index, 'DIR', self.home))
        (self.folder/'video.mp4').write_bytes(b'video')
        (self.folder/'shared.osb').write_text('[Events]\nSprite,Background,Centre,"bg.png",320,240\n F,0,0,1000,0,1\n')
        path = self.folder/'0.osu'
        path.write_text(path.read_text().replace('[HitObjects]',
            '[Events]\nVideo,345,"video.mp4"\nSprite,Foreground,Centre,"fg.png",320,240\n F,0,0,1000,0,1\n[HitObjects]'))
        self.assertNotIn('background', self.request())
        movie = self.request(video=True)['background']
        self.assertEqual(movie, dict(video=(self.folder/'video.mp4').as_uri(), offset=345))
        self.assertFalse(list(self.home.glob('*.js')))
        board = self.request(storyboard=True)['background']
        self.assertNotIn('video', board)
        self.assertEqual(len(board['sb']), 2)
        self.assertEqual(self.request(video=True, storyboard=True)['background'], {**movie, **board})
        (self.folder/'other.osu').write_text((self.folder/'1.osu').read_text().replace('Mode:1', 'Mode:0'))
        other = self.request(key='other.osu', video=True, storyboard=True)['background']
        self.assertEqual(other['sb'], board['sb'][:1])
        self.assertNotIn('video', other)

    def test_selected_skin_then_default_only(self):
        for folder in (self.current, self.default, self.extra):
            (folder/'cursor.png').write_bytes(b'test')
        (self.default/'hitcircle.png').write_bytes(b'test')
        (self.extra/'hitcircleoverlay.png').write_bytes(b'test')
        (self.extra/'normal-hitwhistle.wav').write_bytes(b'extra')
        data = self.request()
        self.assertEqual(data['images']['cursor'], (self.current/'cursor.png').as_uri())
        self.assertEqual(data['images']['hitcircle'], (self.default/'hitcircle.png').as_uri())
        self.assertNotIn('hitcircleoverlay', data['images'])
        self.assertNotIn('missing', data)
        self.assertIn('normal-hitwhistle',data['objects'][1]['hits'][0][1])
        self.assertEqual(self.request('skin'), {'name': 'Current'})
        self.assertEqual(auto.skin_layers(auto.skin()[0]), [self.current, self.default])
        (self.current/'normal-hitnormal.wav').write_bytes(b'game')
        with patch.object(paths, 'choose', return_value=self.extra):
            result = self.request('choose')
        self.assertEqual(result, {'name': 'Custom'})
        self.assertEqual(auto.skin_layers(auto.skin()[0]), [self.extra, self.default])
        data = self.request()
        self.assertIn('hitcircleoverlay', data['images'])
        self.assertEqual(data['images']['hitcircle'], (self.default/'hitcircle.png').as_uri())
        self.assertIn(data['objects'][1]['hits'][0][1][1],data['samples'])
        self.assertNotIn(data['objects'][0]['hits'][0][1][0],data['samples'])
        auto.SKIN_FILE.write_text(str(self.home/'missing'), 'utf8')
        self.assertEqual(auto.skin_layers(auto.skin()[0]), [self.default])
        self.assertEqual(self.request('reset')['name'], 'Current')

    def test_default_is_a_single_skin(self):
        other = self.home/'Skins'/'Default Skin'
        other.mkdir()
        (other/'hitcircle.png').write_bytes(b'test')
        self.assertNotIn('hitcircle', self.request()['images'])
        self.assertEqual(auto.skin_layers(self.default), [self.default])

    def test_skin_score_prefix(self):
        (self.current/'skin.ini').write_text('[Fonts]\nScorePrefix: UI/num\nComboPrefix: UI/combo\nScoreOverlap: 4\nHitCircleOverlap: 14', 'utf8')
        (self.current/'UI').mkdir()
        for name in ('UI/num-0@2x.png','UI/combo-0.png','UI/num-percent.png','scorebar-bg.png'):
            (self.current/name).write_bytes(b'test')
        data = self.request()
        self.assertEqual(data['overlap']['score'], 4)
        self.assertEqual(data['overlap']['hitcircle'], 14)
        self.assertIn('num-0',data['images']['score-0'])
        self.assertIn('combo-0',data['images']['combo-0'])
        self.assertIn('score-percent',data['images'])
        self.assertIn('scorebar-bg',data['images'])

    def test_cursor_options_and_preview(self):
        (self.current/'skin.ini').write_text('[General]\nCursorRotate: 0\nCursorExpand: 0\nCursorTrailRotate: 1', 'utf8')
        (self.current/'cursor@2x.png').write_bytes(b'preview')
        self.assertEqual(self.request('skin',preview=True)['preview'],(self.current/'cursor@2x.png').as_uri())
        self.assertEqual(self.request()['cursor'],dict(CursorExpand=False,CursorCentre=True,
                                                       CursorRotate=False,CursorTrailRotate=True))

    def test_map_skin_cursor_and_colour_preferences_are_independent(self):
        for folder in (self.current, self.folder):
            for filename in ('cursor.png', 'cursormiddle.png', 'cursortrail.png', 'reversearrow.png'):
                (folder/filename).write_bytes(b'image')
        (self.current/'skin.ini').write_text('[General]\nCursorRotate:0\n[Colours]\nCombo1:1,2,3\nSliderBorder:4,5,6')
        path = self.folder/'0.osu'
        path.write_text(path.read_text().replace('[HitObjects]',
            '[Colours]\nCombo1:7,8,9\nSliderBorder:10,11,12\n[HitObjects]'))
        data = self.request()
        self.assertEqual(data['images']['cursor'], (self.folder/'cursor.png').as_uri())
        self.assertEqual(data['colours'], ['rgb(7,8,9)'])
        self.assertEqual(data['SliderBorder'], 'rgb(10,11,12)')
        locked = self.request(skinCursor=True, skinColours=True)
        for key in ('cursor', 'cursortrail', 'cursormiddle'):
            self.assertEqual(locked['images'][key], (self.current/(key+'.png')).as_uri())
        self.assertFalse(locked['cursor']['CursorRotate'])
        self.assertEqual(locked['images']['reversearrow'], (self.folder/'reversearrow.png').as_uri())
        self.assertEqual(locked['colours'], ['rgb(1,2,3)'])
        self.assertEqual(locked['SliderBorder'], 'rgb(4,5,6)')
        ignored = self.request(ignoreMapSkin=True)
        self.assertEqual(ignored['images']['reversearrow'], (self.current/'reversearrow.png').as_uri())
        self.assertEqual(ignored['images']['cursor'], locked['images']['cursor'])
        self.assertEqual(ignored['colours'], data['colours'])

    def test_seek_audio_only_for_selected_variable_rate_mp3(self):
        path = self.folder/'a.mp3'
        path.write_bytes(b'ID3\x04\0\0\0\0\0\x04XingInfo')
        self.assertNotIn('_seekSource', self.request(preciseSeek=True))
        for header in (b'Xing', b'VBRI'):
            path.write_bytes(b'ID3\x04\0\0\0\0\0\x04test'+header)
            self.assertNotIn('_seekSource', self.request())
            self.assertEqual(self.request(preciseSeek=True)['_seekSource'],str(path))
            self.assertNotIn('_seekSource', self.request(preciseSeek=True,id='wrong'))

    def test_seek_audio_for_selected_ogg(self):
        chart = self.folder/'0.osu'
        template = chart.read_text('utf8')
        for name in ('a.ogg', 'a.OGA', 'a.opus'):
            path = self.folder/name
            chart.write_text(template.replace('a.mp3', name), 'utf8')
            self.track['id'] = library.song_id(str(path))
            path.write_bytes(b'invalid')
            self.assertNotIn('_seekSource', self.request(preciseSeek=True))
            path.write_bytes(b'OggS')
            self.assertNotIn('_seekSource', self.request())
            self.assertEqual(self.request(preciseSeek=True)['_seekSource'], str(path))
            self.assertNotIn('_seekSource', self.request(preciseSeek=True, id='wrong'))

    def test_audio_source(self):
        (self.folder/'normal-hitnormal.wav').write_bytes(b'map')
        (self.current/'normal-hitnormal.wav').write_bytes(b'skin')
        for source in ['map','skin']:
            data = self.request(source=source)
            key = data['objects'][0]['hits'][0][1][0]
            self.assertEqual(base64.b64decode(data['samples'][key]), source.encode())
