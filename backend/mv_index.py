"""Build local, browser-readable MV references without modifying beatmaps."""
import base64
import csv
import gzip
import hashlib
import math
from pathlib import Path
import re

from .paths import BASE

DIR = BASE / '.cache' / 'mv'
DIR.mkdir(exist_ok=True, parents=True)
VIDEO = {'.avi','.flv','.mov','.mp4','.m4v','.mpg','.mpeg','.wmv','.mkv','.webm'}
SPRITE = re.compile(rb'(?im)^[ \t]*(?:Sprite|Animation|4|6)[ \t]*,')
MOVIE = re.compile(rb'(?im)^[ \t]*(?:Video|1)[ \t]*,[^\r\n]+')
SAMPLES = re.compile(rb'(?im)^[ \t]*(?:Sample|5)[ \t]*,[^\r\n]*(?:\r?\n|$)')

def has_storyboard(body):
    if not SPRITE.search(body):
        return False
    # Some sets only hide the static background with an instantaneous fade.
    if len(body)<4096:
        lines=[line.strip().lstrip(b'_') for line in body.splitlines()
               if line.startswith((b' ',b'_',b'\t')) and line.strip()]
        if all(re.fullmatch(rb'F,\d+,-?\d+,,0(?:\.0+)?',line) for line in lines):
            return False
    return True

def events(raw):
    parts = re.split(rb'(?m)^[ \t]*\[([^\]\r\n]+)\][ \t]*\r?$',raw.lstrip(b'\xef\xbb\xbf'))
    return {k.lower():v for k,v in zip(parts[1::2],parts[2::2])}

def visuals(parts,lookup,storyboard=True):
    body = parts.get(b'events',b'')
    out = {}
    for match in MOVIE.finditer(body):
        try:
            fields = next(csv.reader([match[0].decode('utf8','replace')],skipinitialspace=True))
            offset = float(fields[1])
            path = lookup(fields[2],VIDEO)
            if path and math.isfinite(offset):
                out.update(video=Path(path).as_uri(),offset=offset)
                break
        except (IndexError,ValueError,csv.Error):
            continue
    if storyboard and has_storyboard(body):
        # Sound samples are not visual commands and must not create MV variants.
        if b'sample,' in body.lower() or b'\n5,' in body:
            body = SAMPLES.sub(b'',body)
        data = parts.get(b'variables',b'')+b'\n'+body
        key = hashlib.sha256(data).hexdigest()[:24]
        target = DIR/(key+'.js')
        if not target.exists():
            encoded = base64.b64encode(gzip.compress(data,compresslevel=1,mtime=0))
            target.write_bytes(b'window.osuSB("'+key.encode()+b'","'+encoded+b'")')
        out['sb']=[key]
    return out

def attach(row,base,local,version,folder,wide,object_count):
    mv = {**base,**local}
    if not mv:
        return
    if 'sb' in mv:
        mv['sb']=list(dict.fromkeys(base.get('sb',[])+local.get('sb',[])))
        mv['base']=folder.as_uri()+'/'
        mv['wide']=wide
    # A shared .osb owns the presentation, even if individual maps overlay
    # different credits. Keep the chosen map's local layers and display mode.
    shared=base.get('sb')
    visual_key=('shared',tuple(shared)) if shared else ('local',tuple(mv.get('sb',[])),mv.get('wide'))
    key=(visual_key,mv.get('video'),mv.get('offset'))
    choices=row.setdefault('_mv_choices',{})
    if key not in choices or object_count>choices[key][0]:
        choices[key]=(object_count,dict(mv,label=version,folder=folder.name))

def finalize(row):
    choices=row.pop('_mv_choices',{})
    if choices:
        row['mv']=[mv for _,mv in choices.values()]
