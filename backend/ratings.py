"""Read stable ratings and calculate Auto difficulty profiles for local charts."""
from functools import lru_cache
import hashlib
import math
import struct
from threading import Lock

from . import paths

_lock = Lock()


def parse(raw):
    pos = 0

    def integer():
        nonlocal pos
        value = struct.unpack_from('<i', raw, pos)[0]
        pos += 4
        return value

    def string():
        nonlocal pos
        pos += 1
        if raw[pos-1] == 0:
            return b''
        if raw[pos-1] != 11:
            raise ValueError
        n = 0
        for shift in range(0, 35, 7):
            b = raw[pos]
            pos += 1
            n |= (b & 127) << shift
            if b < 128:
                pos += n
                if pos > len(raw):
                    raise ValueError
                return raw[pos-n:pos]
        raise ValueError

    version = integer()
    if version < 20140609:
        return {}
    pos += 13
    string()
    result = {}
    for _ in range(integer()):
        if version < 20191106:
            pos += 4
        for _ in range(7):
            string()
        checksum = string()
        string()
        pos += 1 + 6 + 8 + 16 + 8
        stars = [None]*4
        for mode in range(4):
            count = integer()
            if count <= 0:
                continue
            # Stable moved from double to single precision in January 2025.
            kind = raw[pos+5]
            if kind not in (12, 13):
                raise ValueError
            width = 10 if kind == 12 else 14
            end = pos + count*width
            if end > len(raw):
                raise ValueError
            for offset in range(pos, end, width):
                if raw[offset:offset+5] == b'\x08\0\0\0\0':
                    stars[mode] = struct.unpack_from('<f' if width==10 else '<d', raw, offset+6)[0]
                    break
            pos = end
        pos += 12
        points = integer()
        if points < 0:
            raise ValueError
        pos += points*17 + 22
        mode = raw[pos]
        pos += 1
        if mode < 4 and stars[mode] and 0 < stars[mode] < 1000:
            result[checksum.lower()] = stars[mode]
        string()
        string()
        pos += 2
        string()
        pos += 10
        string()
        pos += 18
    return result


@lru_cache(maxsize=1)
def _load(file, size, modified):
    try:
        return parse(file.read_bytes())
    except (ValueError, IndexError, struct.error):
        return {}


def database(root):
    if not root:
        return {}
    try:
        file = root.parent/'osu!.db'
        if not file.is_file():
            file = next((home/'osu!.db' for home in paths.installations()
                         if (home/'osu!.db').is_file() and paths.beatmaps(home).resolve()==root.resolve()), None)
        if not file:
            return {}
        stat = file.stat()
        with _lock:
            return _load(file, stat.st_size, stat.st_mtime_ns)
    except OSError:
        return {}

_calculated = {}


def mod_profile(profile):
    if not isinstance(profile, dict) or not isinstance(profile.get('mods'), dict):
        raise ValueError
    mods = profile['mods']
    rate = float(mods['rate'])
    stats = tuple(float(profile[k]) for k in ('cs', 'ar', 'hp', 'od'))
    if not .5 <= rate <= 2 or not all(0 <= v <= 10 for v in stats):
        raise ValueError
    return (rate, *stats, *(bool(mods.get(k)) for k in ('hidden', 'flashlight', 'flipX', 'flipY')))


def difficulty(pp, profile):
    if not profile:
        return pp.Difficulty()
    rate, cs, ar, hp, od, hd, fl, x, y = profile
    mods = [name for name, enabled in (('HD', hd), ('FL', fl)) if enabled]
    if x or y:
        # MR defaults to horizontal. The other axes use the lazer reflection setting.
        mods.append(dict(acronym='MR', settings={'reflection': '2' if x else '1'}) if y else 'MR')
    # Auto already applied HR/EZ and combined both reflections. Pass pre-clock
    # stats so the clock scales AR and OD exactly once, including custom rates.
    return pp.Difficulty(mods=mods, clock_rate=rate, cs=cs, ar=ar, hp=hp, od=od)


def local(raw, index, profile=None):
    checksum = hashlib.md5(raw, usedforsecurity=False).hexdigest().encode('ascii')
    if profile is None and checksum in index:
        return dict(stars=index[checksum], starSource='osu!.db')
    key = (checksum, profile)
    if key not in _calculated:
        try:
            import rosu_pp_py as pp
        except (ImportError, OSError):
            return {}
        try:
            beatmap = pp.Beatmap(bytes=raw)
            if beatmap.is_suspicious():
                return {}
            stars = difficulty(pp, profile).calculate(beatmap).stars
            if not math.isfinite(stars) or stars < 0:
                return {}
        except (pp.ParseError, pp.ArgsError, pp.ConvertError, ValueError, TypeError, RuntimeError, OverflowError):
            return {}
        if len(_calculated) >= 4096:
            _calculated.clear()
        _calculated[key] = stars
    return dict(stars=_calculated[key], starSource='本地计算')
