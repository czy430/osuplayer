"""Read just the requested local difficulty and its skin, independently of the library cache."""
import base64
from functools import lru_cache
import json
import math
import os
from pathlib import Path
import re

from . import library, paths, mv_index, ratings

SKIN_FILE = library.CACHE / 'auto-skin.txt'
BANKS = ('normal', 'soft', 'drum')
IMAGES = ('hitcircle', 'hitcircleoverlay', 'approachcircle', 'cursor', 'cursortrail', 'cursormiddle', 'followpoint', 'sliderb0',
          'sliderb', 'sliderfollowcircle', 'sliderendcircle', 'sliderscorepoint', 'reversearrow',
          'spinner-circle', 'spinner-background', 'spinner-approachcircle', 'spinner-spin', 'spinner-clear',
          'spinner-bottom', 'spinner-middle', 'spinner-middle2', 'spinner-top', 'spinner-glow', 'spinner-metre')


def fields(raw):
    result = {}
    for line in raw.decode('utf-8-sig', 'replace').splitlines():
        key, sep, value = line.partition(':')
        if sep:
            result[key.strip()] = value.strip()
    return result


def number(value, default, low, high):
    try:
        n = float(value)
        if math.isfinite(n):
            return max(low, min(high, n))
    except (ValueError, TypeError):
        pass
    return default


def game_skin():
    if not library.ROOT:
        return None
    for home in dict.fromkeys([library.ROOT.parent, *paths.installations()]):
        if home != library.ROOT.parent and paths.beatmaps(home).resolve() != library.ROOT_REAL:
            continue
        cfg = home / ('osu!.' + os.environ.get('USERNAME', '') + '.cfg')
        if not cfg.is_file():
            continue
        for line in cfg.read_text('utf-8-sig', errors='replace').splitlines():
            key, sep, name = line.partition('=')
            if sep and key.strip() == 'Skin':
                skins = (home / 'Skins').resolve()
                if Path(name.strip()).name != name.strip() or ':' in name:
                    continue
                folder = (skins / name.strip()).resolve()
                if folder.parent == skins and folder.is_dir():
                    return folder
    return None


def skin():
    if SKIN_FILE.is_file():
        folder = Path(SKIN_FILE.read_text('utf8'))
        return (folder if folder.is_dir() else None), False
    return game_skin(), True


def skin_layers(selected):
    """Use only the chosen skin and the first installed default skin."""
    layers = [selected] if selected else []
    roots = [library.ROOT.parent/'Skins'] if library.ROOT else []
    if selected:
        roots.append(selected.parent)
    roots.extend(home/'Skins' for home in paths.installations())
    for root in dict.fromkeys(roots):
        for name in ('Default', 'Default Skin', 'osu!default'):
            folder = root/name
            if folder.is_dir():
                default = folder.resolve()
                if default != selected:
                    layers.append(default)
                return layers
    return layers


def difficulty_files(request, index=None, profiles=None):
    folder = request['folder']
    if not folder or Path(folder).name != folder or ':' in folder or folder in ('.', '..'):
        raise ValueError
    base = library.ROOT
    if re.fullmatch(r'lazer-[0-9a-f]{32}-[0-9a-f]{16}', folder) and library.lazer_source():
        base = library.CACHE/'lazer'
    if base is None:
        raise ValueError
    root = base / folder
    if root.resolve().parent != base.resolve():
        raise ValueError
    for path in sorted(root.glob('*.osu')):
        if path.resolve().parent != root.resolve() or path.stat().st_size > 32*1024*1024:
            continue
        raw = path.read_bytes()
        head, _, objects = raw.partition(b'[HitObjects]')
        parts = mv_index.events(head)
        general = fields(parts.get(b'general', b''))
        track = library.asset(root, general.get('AudioFilename', ''), library.AUDIO)
        if not track or library.song_id(track) != request['id'] or not objects.strip():
            continue
        if general.get('Mode', '0') != '0':
            continue
        meta = fields(parts.get(b'metadata', b''))
        ids = {}
        for key, field in [('beatmapId', 'BeatmapID'), ('setId', 'BeatmapSetID')]:
            value = meta.get(field, '')
            if re.fullmatch(r'[1-9]\d{0,9}', value):
                ids[key] = int(value)
        if profiles is not None:
            if path.name not in profiles:
                continue
            ids.update(ratings.local(raw, {}, ratings.mod_profile(profiles[path.name])))
        elif index is not None:
            ids.update(ratings.local(raw, index))
        difficulty = fields(parts.get(b'difficulty', b''))
        od = number(difficulty.get('OverallDifficulty'), 5, 0, 10)
        ids.update(cs=number(difficulty.get('CircleSize'), 4, 0, 10),
                   hp=number(difficulty.get('HPDrainRate'), 5, 0, 10),
                   od=od, ar=number(difficulty.get('ApproachRate'), od, 0, 10))
        yield dict(**ids, key=path.name, name=meta.get('Version') or path.stem, mode=0,
                   count=objects.count(b'\n')), root, parts, general, objects


@lru_cache(maxsize=16)
def texture_url(image, modified, size):
    # Some stable skins ship a long TIFF hold texture under a .png filename.
    # Keep the cache in memory and invalidate it whenever the original changes.
    if not size:
        return None
    with image.open('rb') as stream:
        if stream.read(4) not in (b'II*\x00', b'MM\x00*'):
            return image.as_uri()
    if size > 64*1024*1024:
        return None
    import cv2
    import numpy as np
    try:
        data = cv2.imdecode(np.fromfile(image, dtype=np.uint8), cv2.IMREAD_UNCHANGED)
        if data is None:
            return None
        h, w = data.shape[:2]
        if h > 4096 or w > 1024:
            data = cv2.resize(data, (min(w, 1024), min(h, 4096)), interpolation=cv2.INTER_AREA)
        ok, encoded = cv2.imencode('.png', data)
        if ok:
            return 'data:image/png;base64,' + base64.b64encode(encoded).decode('ascii')
    except (ValueError, cv2.error):
        return None


def cursor_settings(folder):
    config = {}
    if folder:
        ini = folder/'skin.ini'
        if ini.is_file() and ini.resolve().parent == folder and ini.stat().st_size < 1024*1024:
            general = mv_index.events(ini.read_bytes()).get(b'general', b'')
            config = {k.lower():v.split('//')[0].strip().lower() for k,v in fields(general).items()}
    return {key:config.get(key.lower(), default) not in ('0','false')
            for key, default in [('CursorRotate','1'), ('CursorTrailRotate','0'),
                                 ('CursorExpand','1'), ('CursorCentre','1')]}


def object_colours(parts):
    return {k: 'rgb(' + v + ')' for k, v in fields(parts.get(b'colours', b'')).items()
            if re.fullmatch(r'Combo[1-8]|SliderBorder|SliderTrackOverride', k)
            and re.fullmatch(r'\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}', v)}


def skin_images(folder):
    images, colours = {}, {}
    if not folder:
        return images, colours, {}
    names = {name: name for name in IMAGES}
    names.update({f'default-{i}':f'default-{i}' for i in range(10)})
    fonts = {}
    ini = folder / 'skin.ini'
    if ini.is_file() and ini.resolve().parent == folder and ini.stat().st_size < 1024*1024:
        raw = ini.read_bytes()
        parts = mv_index.events(raw)
        fonts = fields(parts.get(b'fonts', b''))
        prefix = fonts.get('HitCirclePrefix', 'default')
        for i in range(10):
            names[f'default-{i}'] = prefix.replace('\\', '/') + '-' + str(i)
        colours = object_colours(parts)
    spacing = {}
    if 'HitCircleOverlap' in fonts:
        spacing['hitcircle'] = number(fonts['HitCircleOverlap'], 0, -100, 100)
    for family in ('Score', 'Combo'):
        prefix = fonts.get(family+'Prefix', 'score').replace('\\', '/')
        if family+'Overlap' in fonts:
            spacing[family.lower()] = number(fonts[family+'Overlap'], 0, -30, 30)
        for glyph in [*'0123456789', 'dot', 'percent', 'x']:
            names[family.lower()+'-'+glyph] = prefix+'-'+glyph
    for name in ('scorebar-bg', 'scorebar-colour', 'scorebar-colour-0', 'scorebar-marker'):
        names[name] = name
    for key, name in names.items():
        if ':' in name or '..' in name or name.startswith('/'):
            continue
        for suffix in ('@2x.png', '.png'):
            image = folder / (name + suffix)
            if image.resolve().is_relative_to(folder) and image.is_file():
                stat = image.stat()
                url = texture_url(image, stat.st_mtime_ns, stat.st_size)
                if url:
                    images[key] = url
                    break
    if 'sliderb0' not in images and 'sliderb' in images:
        images['sliderb0'] = images['sliderb']
    if 'scorebar-colour' not in images and 'scorebar-colour-0' in images:
        images['scorebar-colour'] = images['scorebar-colour-0']
    for glyph in [*'0123456789', 'x']:
        if 'score-'+glyph in images:
            images.setdefault('combo-'+glyph, images['score-'+glyph])
    return images, colours, spacing


@lru_cache(maxsize=32)
def visible_diameter(path, modified):
    # Skin padding varies. Measure the visible diameter, excluding faint shadows.
    import cv2
    import numpy as np
    try:
        img = cv2.imdecode(np.fromfile(path, dtype=np.uint8), cv2.IMREAD_UNCHANGED)
        if img is None or img.ndim != 3 or img.shape[2] != 4:
            return 0
        _, _, w, h = cv2.boundingRect((img[:, :, 3] > 60).astype('uint8'))
        return max(w,h) / (2 if path.stem.lower().endswith('@2x') else 1)
    except (OSError, ValueError, cv2.error):
        return 0


def texture_diameter(url):
    from urllib.request import url2pathname
    if not url or not url.startswith('file:'):
        return 0
    path = Path(url2pathname(url[5:]))
    return visible_diameter(path, path.stat().st_mtime_ns)


def chart(entry, folder, parts, general, raw, use_map, options=None):
    options = options or {}
    difficulty = fields(parts.get(b'difficulty', b''))
    mult = number(difficulty.get('SliderMultiplier'), 1.4, .1, 10)
    tick_rate = number(difficulty.get('SliderTickRate'), 1, .1, 16)
    layers = skin_layers(skin()[0])
    images, colours, slider_colours = {}, [], {}
    overlap = {}
    for layer in reversed(layers):
        textures, palette, spacing = skin_images(layer)
        images.update(textures)
        overlap.update(spacing)
        colours = [v for k, v in sorted(palette.items()) if k.startswith('Combo')] or colours
        slider_colours.update({k: v for k, v in palette.items() if k.startswith('Slider')})
    cursor_folder = layers[0] if layers else None
    if not options.get('ignoreMapSkin'):
        textures, _, spacing = skin_images(folder)
        if options.get('skinCursor'):
            for key in ('cursor', 'cursortrail', 'cursormiddle'):
                textures.pop(key, None)
        elif 'cursor' in textures:
            cursor_folder = folder
        images.update(textures)
        overlap.update(spacing)
    if not options.get('skinColours'):
        palette = object_colours(parts)
        colours = [v for k, v in sorted(palette.items()) if k.startswith('Combo')] or colours
        slider_colours.update({k: v for k, v in palette.items() if k.startswith('Slider')})
    points = []
    for row in parts.get(b'timingpoints', b'').splitlines():
        try:
            data = row.split(b',')
            points.append((int(float(data[0])), float(data[1]), data))
        except (IndexError, ValueError, OverflowError):
            continue
    points.sort(key=lambda point: point[0])
    beat, sv, index, volume, pos = 500, 1, 0, 100, 0
    default = general.get('SampleSet', 'normal').lower()
    if default not in BANKS:
        default = 'normal'
    bank = default
    objects, samples, lookup = [], {}, {}
    remaining = 12*1024*1024

    def sample(name, idx, custom):
        nonlocal remaining
        if (name, idx, custom) in lookup:
            return lookup[name, idx, custom]
        choices = []
        if use_map:
            if custom and Path(custom).name == custom and ':' not in custom:
                choices.append((folder, custom))
            if idx:
                choices.extend((folder, name + (str(idx) if idx > 1 else '') + ext)
                               for ext in ('.wav', '.ogg', '.mp3'))
        for skin_dir in layers:
            choices.extend((skin_dir, name + ext) for ext in ('.wav', '.ogg', '.mp3'))
        result = name
        for rank, (base, file) in enumerate(choices):
            path = base / file
            if path.suffix.lower() not in ('.wav', '.ogg', '.mp3') or not path.is_file():
                continue
            if path.resolve().parent != base.resolve():
                continue
            key = str(rank) + '/' + file
            if key not in samples:
                size = path.stat().st_size
                if not size or size > min(remaining, 1024*1024):
                    continue
                samples[key] = base64.b64encode(path.read_bytes()).decode('ascii')
                remaining -= size
            result = key
            break
        lookup[name, idx, custom] = result
        return result

    def sounds(flags, spec, edge=''):
        values = (spec.split(':', 4) + ['']*5)[:5]
        if edge:
            values[:2] = (edge.split(':') + [''])[:2]
        primary = BANKS[int(values[0])-1] if values[0] in ('1','2','3') else bank
        extra = BANKS[int(values[1])-1] if values[1] in ('1','2','3') else primary
        idx = int(number(values[2], 0, 0, 99999)) or index
        gain = number(values[3], 0, 0, 100) or volume
        files = [sample(primary + '-hitnormal', idx, values[4])]
        for bit, addition in [(2,'whistle'), (4,'finish'), (8,'clap')]:
            if flags & bit:
                files.append(sample(extra + '-hit' + addition, idx, ''))
        return [gain, files]

    for line in raw.decode('utf8', 'replace').splitlines():
        try:
            f = line.split(',')
            x, y, t, kind, flags = map(int, f[:5])
            if not (-60000 <= t <= 86400000 and abs(x) < 10000 and abs(y) < 10000):
                continue
            while pos < len(points) and points[pos][0] <= t:
                _, value, data = points[pos]
                pos += 1
                if math.isfinite(value) and value > 0:
                    beat, sv = min(value, 60000), 1
                elif value < 0:
                    sv = max(.1, min(10, -100/value))
                if len(data) >= 6:
                    bank = BANKS[int(data[3])-1] if data[3] in (b'1',b'2',b'3') else default
                    index = int(number(data[4], 0, 0, 99999))
                    volume = number(data[5], 100, 0, 100)
            obj = dict(x=x, y=y, t=t, end=t, kind=kind, flags=flags)
            if kind & 2:
                repeats = int(number(f[6], 1, 1, 256))
                length = number(f[7], 0, 0, 50000)
                span = length * beat / (100 * mult * sv)
                obj.update(curve=f[5], repeats=repeats, length=length, end=t+span*repeats)
                obj['tickDistance'] = 100 * mult * sv / tick_rate
                edge_flags = f[8].split('|') if len(f)>8 else []
                banks = f[9].split('|') if len(f)>9 else []
                obj['hits'] = [sounds(int(edge_flags[i]) if i<len(edge_flags) and edge_flags[i] else flags,
                                      f[10] if len(f)>10 else '', banks[i] if i<len(banks) else '')
                               for i in range(repeats+1)]
            else:
                spec = f[5] if len(f)>5 else ''
                if kind & 8:
                    obj['end'] = max(t, int(f[5]))
                    spec = f[6] if len(f)>6 else ''
                elif not kind & 1:
                    continue
                obj['hits'] = [sounds(flags, spec)]
            if obj['end'] <= 86400000:
                objects.append(obj)
        except (ValueError, IndexError, OverflowError):
            continue
    if not objects:
        raise ValueError
    visual = dict(overlap=overlap)
    visual['cursor'] = cursor_settings(cursor_folder)
    visual['circleDiameter'] = max(104, texture_diameter(images.get('hitcircle')),
                                   texture_diameter(images.get('hitcircleoverlay')))
    visual['stackLeniency'] = number(general.get('StackLeniency'), .7, 0, 1)
    visual.update(slider_colours)
    return dict(**entry, **visual, objects=sorted(objects,key=lambda o:o['t']),
                samples=samples, images=images, colours=colours)


def background(folder, parts, general, video, storyboard):
    # The library groups similar MV variants. Auto needs the exact difficulty.
    def lookup(name, extensions):
        return library.asset(folder, name, extensions) if video else ''
    shared = library.shared_visuals(folder, lookup, storyboard)
    local = mv_index.visuals(parts, lookup, storyboard)
    result = {}
    if video:
        source = local if 'video' in local else shared
        if 'video' in source:
            result.update(video=source['video'], offset=source['offset'])
    if storyboard:
        layers = list(dict.fromkeys(shared.get('sb', []) + local.get('sb', [])))
        if layers:
            result.update(sb=layers, base=folder.as_uri()+'/', wide=general.get('WidescreenStoryboard') == '1')
    return result


SEEK_FORMATS = {'.ogg': 'ogg', '.oga': 'ogg', '.opus': 'ogg', '.mp3': 'mp3'}


def needs_seek_audio(path):
    fmt = SEEK_FORMATS.get(path.suffix.lower())
    # WebView2 can resume Ogg playback at a different sample after a seek.
    if fmt == 'ogg':
        with path.open('rb') as stream:
            return stream.read(4) == b'OggS'
    # Xing and VBRI locate the byte stream only approximately on seek.
    if fmt != 'mp3':
        return False
    with path.open('rb') as stream:
        header = stream.read(10)
        if header.startswith(b'ID3') and len(header) == 10:
            size = 0
            for b in header[6:]:
                size = (size << 7) | (b & 127)
            stream.seek(10 + size)
        else:
            stream.seek(0)
        first = stream.read(4096)
    return b'Xing' in first or b'VBRI' in first


def request(raw):
    try:
        data = json.loads(raw)
        action = data['action']
        if action in ('skin', 'choose', 'reset'):
            if action == 'choose':
                selected = paths.choose('skin', skin()[0])
                if selected:
                    SKIN_FILE.write_text(str(selected), 'utf8')
            elif action == 'reset':
                SKIN_FILE.unlink(missing_ok=True)
            folder, follow = skin()
            result = dict(name=folder.name if folder else ('默认皮肤' if follow else '所选目录不可用'))
            if data.get('preview'):
                for layer in skin_layers(folder):
                    for name in ('cursor@2x.png', 'cursor.png'):
                        image = layer/name
                        if image.resolve().parent == layer and image.is_file():
                            result['preview'] = image.as_uri()
                            return result
            return result
        if action == 'list':
            return dict(maps=[item[0] for item in difficulty_files(data, ratings.database(library.ROOT))])
        if action == 'modStars' and isinstance(data.get('profiles'), dict):
            return dict(stars={entry['key']: entry.get('stars')
                               for entry, *_ in difficulty_files(data, profiles=data['profiles'])})
        if action == 'play':
            for item in difficulty_files(data):
                if item[0]['key'] == data['key']:
                    result = chart(*item, use_map=data.get('source') != 'skin', options=data)
                    if data.get('preciseSeek'):
                        # Use only the audio validated against this difficulty and song ID.
                        track = library.asset(item[1], item[3]['AudioFilename'], library.AUDIO)
                        if track and library.song_id(track) == data['id'] and needs_seek_audio(Path(track)):
                            result['_seekSource'] = track
                    video, storyboard = data.get('video'), data.get('storyboard')
                    if video or storyboard:
                        try:
                            result['background'] = background(*item[1:4], video, storyboard)
                        except (OSError, ValueError, RuntimeError):
                            pass  # Optional media must not prevent Auto playback.
                    return result
    except (OSError, ValueError, KeyError, TypeError, RuntimeError, OverflowError):
        pass
    return dict(error='无法读取谱面或皮肤，请检查文件并重新选择。')
