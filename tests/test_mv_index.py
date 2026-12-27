import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from backend import mv_index
from backend.library import ROOT, scan_set


class StoryboardVersions(unittest.TestCase):
    def test_shared_file_keeps_main_difficulty_layers(self):
        row = {}
        shared = {'sb':['shared']}
        for name, count in [('early',10), ('main',50), ('late',20)]:
            mv_index.attach(row, shared, {'sb':[name]}, name, ROOT, name=='main', count)
        mv_index.finalize(row)
        self.assertEqual(len(row['mv']),1)
        self.assertEqual(row['mv'][0]['label'],'main')
        self.assertEqual(row['mv'][0]['sb'],['shared','main'])
        self.assertTrue(row['mv'][0]['wide'])

    def test_inline_sound_samples_do_not_split_visuals(self):
        with TemporaryDirectory() as temp, patch.object(mv_index,'DIR',Path(temp)):
            row = {}
            for image, sound in [('a','Sample'),('a','5'),('b','Sample')]:
                body = (f'Sprite,Foreground,Centre,"{image}.png",320,240\n F,0,0,500,0,1\n'
                        f'{sound},123,0,"{sound}.wav",50\n').encode()
                local = mv_index.visuals({b'events':body},None)
                mv_index.attach(row,{},local,image,ROOT,True,30)
            mv_index.finalize(row)
            self.assertEqual([m['label'] for m in row['mv']],['a','b'])

    def test_different_videos_still_selectable(self):
        row = {}
        for video in ('intro.mp4','special.mp4'):
            mv_index.attach(row,{'sb':['shared']},{'video':video},video,ROOT,True,10)
        mv_index.finalize(row)
        self.assertEqual(len(row['mv']),2)

    def test_everlasting_eternity(self):
        folder=next(ROOT.glob('2099753 *'),None)
        if not folder:
            self.skipTest('Local reference set not installed')
        with TemporaryDirectory() as temp, patch.object(mv_index,'DIR',Path(temp)):
            songs,maps,errors=scan_set(folder)
        self.assertEqual((len(songs),maps,errors),(1,6,0))
        self.assertEqual(len(songs[0]['versions']),6)
        self.assertEqual([mv['label'] for mv in songs[0]['mv']],['Endless Solo of Solitude'])
        self.assertEqual(len(songs[0]['mv'][0]['sb']),2)


if __name__=='__main__':
    unittest.main()
