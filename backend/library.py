from pathlib import Path
from urllib.request import url2pathname
from . import mv_index, paths, lazer
import unicodedata, math, subprocess, shutil
from collections import Counter
import hashlib, os, re, json, csv, concurrent.futures

ROOT = paths.songs()
BASE = paths.BASE
CACHE = BASE / '.cache'
CACHE.mkdir(exist_ok=True)
INDEX = CACHE/'library.js'
INDEX_VERSION = 2
FIELDS = ('Title','Artist','TitleUnicode','ArtistUnicode','Source','Tags','Creator')
AUDIO = {'.mp3','.ogg','.wav','.m4a','.aac','.flac','.opus','.oga','.wma','.mp4','.webm'}
IMAGE = {'.jpg','.jpeg','.png','.bmp','.webp','.gif','.jfif'}

def lazer_source():
    # The selection and the songs are committed together by replacing the index.
    try:
        with INDEX.open(encoding='utf8') as stream:
            header = stream.read(8192).partition(', "songs":')[0]
        value = json.loads(header.removeprefix('window.osuLibrary=')+'}').get('lazer')
        if value and Path(value).is_absolute():
            return Path(value)
    except (ValueError, OSError, TypeError):
        pass
    return None


def media_path(path):
    return (ROOT_REAL is not None and path.is_relative_to(ROOT_REAL)) or path.is_relative_to(CACHE/'lazer')


def asset(folder, value, extensions):
    value = value.strip().strip('"').replace('\\','/')
    if not value or ':' in value or value.startswith('/') or '..' in value.split('/'):
        return ''
    path = folder/value
    if path.suffix.lower() not in extensions and path.name.lower() not in extensions and not (extensions is AUDIO and path.suffix.lower()=='.727'):
        return ''
    try:
        if path.is_file() and media_path(path.resolve()):
            if path.suffix.lower()=='.727':
                with path.open('rb') as stream:
                    if stream.read(4)!=b'OggS': return ''
            return str(path)
    except (ValueError, OSError, RuntimeError):
        pass
    return ''

ROOT_REAL = ROOT.resolve() if ROOT else None

def set_root(folder):
    global ROOT, ROOT_REAL
    ROOT = folder
    ROOT_REAL = folder.resolve() if folder else None


def prepare():
    saved = paths.read()
    source = lazer.locate()
    # Older builds kept a manually chosen lazer directory only in library.js.
    previous = lazer_source()
    migrate = 'lazer' not in saved and previous != source and lazer.available(previous)
    if migrate:
        source = previous
    if not ROOT or not ROOT.is_dir():
        set_root(paths.songs())
    if not ROOT and not source:
        selected = paths.choose('library')
        if not selected:
            return False
        if lazer.available(selected):
            source = selected
        else:
            set_root(selected)
    if migrate or not saved or saved.get('songs') != ROOT or (not ROOT and saved.get('lazer') != source):
        paths.save(ROOT, paths.downloads(), source)
    return True


def ensure_index(stage=None):
    first_run = not paths.read()
    if not prepare():
        return False
    if first_run or not index_matches():
        scan(lambda i, n: stage('maps', i, n) if stage else None, stage)
    else:
        upgrade_copies()
        if stage:
            stage('cached', 0, 0)
    return True

def index_matches():
    try:
        data = json.loads(INDEX.read_text('utf8').removeprefix('window.osuLibrary='))
        if data.get('root') != str(ROOT or '') or data.get('schema') != INDEX_VERSION:
            return False
        if data.get('lazer') and Path(data['lazer']) != lazer.locate():
            return False
        # A duplicate can become the only surviving installation. Check it too.
        return isinstance(data['songs'], list) and all(audio_exists(row) for row in data['songs'])
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return False


def audio_exists(row):
    uri = row['audio']
    if not uri.startswith('file://'):
        return False
    path = Path(url2pathname(uri[5:]))
    base = CACHE/'lazer' if row.get('lazer') else ROOT
    return bool(base and path.is_relative_to(base) and '..' not in path.parts and path.is_file())


def retain_copy_ids(rows):
    """Keep playlist references only for previously verified identical copies."""
    try:
        old = json.loads(INDEX.read_text('utf8').removeprefix('window.osuLibrary='))
        if old.get('root') != str(ROOT or ''):
            return
        groups = {}
        for row in old['songs']:
            if not row.get('copyOf') and not row.get('formerCopies'):
                continue
            owner = row.get('copyOf') or row['id']
            ids = groups.setdefault(owner, [owner])
            if row['id'] != owner:
                ids.append(row['id'])
            ids.extend(row.get('formerCopies', []))
        live = {row['id']: row for row in rows}
        for ids in groups.values():
            survivor = next((live[i] for i in ids if i in live), None)
            if survivor:
                missing = [i for i in ids if i not in live]
                if missing:
                    survivor['formerCopies'] = missing
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return  # No usable previous index.

def tempo(lines, end):
    points = {}
    for line in lines:
        fields = line.split(b',')
        try:
            if len(fields)>6 and fields[6].strip()==b'0':
                continue
            offset, beat = float(fields[0]), float(fields[1])
            if math.isfinite(offset) and beat>0 and math.isfinite(beat):
                bpm = round(60000/beat,2)
                if 0<bpm and math.isfinite(bpm):
                    points[offset] = bpm
        except (ValueError,IndexError):
            continue
    if not points:
        return None
    times = sorted(points)
    end = end if end is not None else times[-1]+1
    durations = Counter()
    for start,stop in zip(times,times[1:]+[end]):
        if start<end:
            durations[points[start]] += min(stop,end)-start
    if not durations:
        durations[points[times[0]]]=1
    main = durations.most_common(1)[0][0]
    return dict(main=main,low=min(durations),high=max(durations))

def parse(path):
    data = {}
    raw = path.read_bytes()
    head,_,objects = raw.partition(b'[HitObjects]')
    # Local files have no explicit main-difficulty flag. Rank by object count.
    data['objectCount']=sum(1 for line in objects.splitlines() if line.count(b',')>=4 and not line.startswith(b'//'))
    end = None
    for line in reversed(objects.strip().splitlines()[-12:]):
        try:
            end = int(line.split(b',',3)[2])
            break
        except (ValueError,IndexError):
            pass
    parts = mv_index.events(head)
    data['visuals']=parts if b'events' in parts else {}
    data['wide']=bool(re.search(rb'(?im)^WidescreenStoryboard:\s*1',parts.get(b'general',b'')))
    for key,content in parts.items():
        if key==b'timingpoints':
            data['bpm']=tempo(content.splitlines(),end)
        elif key==b'events':
            match=re.search(rb'(?im)^[ \t]*(?:0|Background)\s*,[^\r\n]+',content)
            if match:
                fields=next(csv.reader([match[0].decode('utf8','replace')],skipinitialspace=True))
                if len(fields)>2:
                    data['bg']=fields[2]
        elif key in (b'general',b'metadata'):
            for line in content.decode('utf8','replace').splitlines():
                field,sep,value=line.partition(':')
                field=field.strip()
                if sep and (field in FIELDS+('Version','BeatmapSetID') if key==b'metadata' else field in ('AudioFilename','Mode')):
                    data[field]=value.strip()
    return data

def signature(path):
    with open(path,'rb') as stream:
        return hashlib.file_digest(stream,'sha256').digest()

def mark_copies(rows):
    """Keep IDs for collections, but suppress identical installations in the version picker."""
    candidates = {}
    for row in rows:
        key = (row.get('setId'), row['Artist'], row['Title'], tuple(sorted(row['versions'])))
        candidates.setdefault(key, []).append(row)
    charts = {}
    for group in candidates.values():
        if len(group) < 2:
            continue
        seen = {}
        for row in group:
            base = CACHE/'lazer' if row.get('lazer') else ROOT
            if not base:
                continue
            try:
                folder = (base / row['folder']).resolve()
                audio = Path(url2pathname(row['audio'][5:])).resolve()
                if folder.parent != base.resolve() or not audio.is_relative_to(folder):
                    continue
                if folder not in charts:
                    charts[folder] = tuple(sorted(signature(f) for f in folder.glob('*.osu')
                                                  if f.resolve().parent == folder))
                if not charts[folder]:
                    continue
                key = (charts[folder], signature(audio))
            except (OSError, RuntimeError, ValueError):
                continue
            first = seen.setdefault(key, row)
            if first['folder'] != row['folder']:
                row['copyOf'] = first['id']
                row['versionOf'] = first.get('versionOf', first['id'])

def upgrade_copies():
    # Upgrade schema 2 in place once, without rescanning the library or rebuilding hard links.
    with INDEX.open(encoding='utf8') as stream:
        if '"copiesChecked": true' in stream.read(1024).partition(', "songs":')[0]:
            return
    data = json.loads(INDEX.read_text('utf8').removeprefix('window.osuLibrary='))
    rows = data.pop('songs')
    mark_copies(rows)
    data.update(copiesChecked=True, songs=rows)
    tmp = INDEX.with_suffix('.tmp')
    tmp.write_text('window.osuLibrary='+json.dumps(data, ensure_ascii=False), 'utf8')
    tmp.replace(INDEX)

def normalize(text):
    return ' '.join(unicodedata.normalize('NFKC',text).casefold().split())

def link_versions(rows, stage=None):
    """Keep audio records independent. Only record links for the version picker."""
    sizes=Counter(os.path.getsize(r['audio']) for r in rows if not r.get('group'))
    names, files = {}, {}
    for i, row in enumerate(rows, 1):
        if stage:
            stage('versions', i, len(rows))
        if row.get('group'):
            continue
        key=(normalize(row['Artist']),normalize(row['Title']))
        digest=signature(row['audio']) if sizes[os.path.getsize(row['audio'])]>1 else None
        first=files.get(digest) or (names.get(key) if all(key) else None) or row['id']
        if first!=row['id']:
            row['versionOf']=first
        if digest:
            files[digest]=first
        if all(key):
            names[key]=first

def song_id(audio):
    return hashlib.sha256(os.path.normcase(audio).encode()).hexdigest()[:20]

def shared_visuals(folder, lookup, storyboard=True):
    shared = {}
    for osb in sorted(folder.glob('*.osb')):
        try:
            if osb.resolve().parent != folder.resolve():
                continue
            extra = mv_index.visuals(mv_index.events(osb.read_bytes()), lookup, storyboard)
            if 'sb' in extra:
                shared.setdefault('sb', []).extend(extra.pop('sb'))
            shared.update(extra)
        except (OSError, RuntimeError):
            continue
    return shared

def scan_set(folder):
    songs = {}
    errors = maps = 0
    assets = {}
    def lookup(name,ext):
        if (name,id(ext)) not in assets:
            assets[name,id(ext)] = asset(folder,name,ext)
        return assets[name,id(ext)]
    try:
        paths = sorted(folder.glob('*.osu'))
    except OSError:
        return [],0,1
    shared=shared_visuals(folder,lookup)
    for path in paths:
        maps += 1
        try:
            d = parse(path)
            audio = lookup(d.get('AudioFilename',''),AUDIO)
            if not audio:
                errors += 1
                continue
            row = songs.setdefault(os.path.normcase(audio),dict(audio=audio,bg='',versions=[],bpm=None,**dict.fromkeys(FIELDS,'')))
            if re.fullmatch(r'[1-9]\d{0,9}', d.get('BeatmapSetID','')):
                row.setdefault('setId',d['BeatmapSetID'])
            version=d.get('Version') or path.stem
            if d.get('Mode','0') == '0' and d['objectCount']:
                row['hasStandard'] = True
            mv_index.attach(row,shared,mv_index.visuals(d['visuals'],lookup),version,folder,d['wide'],d['objectCount'])
            if version not in row['versions']:
                row['versions'].append(version)
            if not row['bpm']:
                row['bpm']=d.get('bpm')
            if d.get('bg'):
                bg = lookup(d['bg'],IMAGE)
                if bg:
                    row['bg'] = row['bg'] or bg
                    covers = row.setdefault('_covers',{})
                    labels = covers.setdefault(Path(bg),[])
                    if version not in labels:
                        labels.append(version)
            for key in FIELDS:
                v = d.get(key,'')
                if key=='Tags':
                    row[key] = ' '.join(dict.fromkeys((row[key]+' '+v).split()))
                elif not row[key]:
                    row[key] = v
        except (OSError,ValueError,csv.Error):
            errors += 1
    for row in songs.values():
        mv_index.finalize(row)
        covers = row.pop('_covers',{})
        if len(covers)>1:
            row['backgrounds'] = [dict(url=path.as_uri(),versions=covers[path])
                                  for path in sorted(covers)]
        row['id']=song_id(row['audio'])
        row['folder']=folder.name
        if len(songs)>1:
            row['group']=folder.name
        row['Title'] = row['Title'] or row['TitleUnicode'] or Path(row['audio']).stem
        row['Artist'] = row['Artist'] or row['ArtistUnicode']
    return list(songs.values()),maps,errors

def index_durations(entries, stage=None):
    cache_path = CACHE / 'durations.json'
    try:
        cache = json.loads(cache_path.read_text('utf8'))
    except (OSError, ValueError):
        cache = {}
    probe = shutil.which('ffprobe')
    updated = {}

    def measure(entry):
        try:
            path = entry['audio']
            stat = os.stat(path)
            key = f"{entry['id']}:{stat.st_size}:{stat.st_mtime_ns}"
            seconds = cache.get(key)
            if seconds is None:
                if not probe:
                    return
                result = subprocess.run(
                    [probe, '-v', 'error', '-show_entries', 'format=duration',
                     '-of', 'default=nw=1:nk=1', path],
                    stdin=subprocess.DEVNULL, capture_output=True, timeout=20, check=True,
                    creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
                seconds = float(result.stdout)
            if math.isfinite(seconds) and seconds > 0:
                entry['duration'] = updated[key] = round(seconds, 3)
        except (OSError, ValueError, subprocess.SubprocessError):
            pass

    with concurrent.futures.ThreadPoolExecutor(6) as pool:
        for i, _ in enumerate(pool.map(measure, entries), 1):
            if stage:
                stage('duration', i, len(entries))
            elif i % 500 == 0:
                print(f'Reading durations {i} / {len(entries)}', flush=True)
    if len(updated) < len(entries):
        print('Missing durations:',len(entries)-len(updated),'Check ffprobe availability.')
    tmp = cache_path.with_suffix('.tmp')
    tmp.write_text(json.dumps(updated), encoding='utf8')
    tmp.replace(cache_path)

def scan(progress, stage=None, source=...):
    # A game update can remove a folder between enumeration and publication.
    # Rebuild the version groups once, never commit known broken references.
    try:
        return _scan(progress, stage, source)
    except FileNotFoundError:
        return _scan(progress, stage, source)


def _scan(progress, stage, source):
    previous = lazer_source()
    automatic = source is ...
    if automatic:
        source = lazer.locate()
    stable = ROOT if ROOT and ROOT.is_dir() else None
    if not stable and not source:
        raise lazer.LazerError('未找到谱面目录，请在设置中选择目录')
    folders = sorted(p for p in (stable.iterdir() if stable else ()) if not p.name.startswith('.osu-import-')
                     and p.is_dir() and p.resolve().is_relative_to(ROOT_REAL))
    rows = []
    maps = errors = 0
    progress(0,len(folders))
    with concurrent.futures.ThreadPoolExecutor(6) as pool:
        for i,(songs,n,e) in enumerate(pool.map(scan_set,folders),1):
            rows.extend(songs)
            maps += n
            errors += e
            progress(i,len(folders))
    extra = {}
    additions = []
    if source:
        known = {r['setId'] for r in rows if r.get('setId')}
        try:
            additions, skipped = lazer.materialize(source, CACHE/'lazer', known, progress)
        except (lazer.LazerError, OSError) as exc:
            if not automatic or not rows or previous:
                raise
            extra['scanWarning'] = str(exc)
            source = None
    if source:
        initial = len(rows)
        for folder in additions:
            songs, n, e = scan_set(folder)
            for song in songs:
                song['lazer'] = True
            rows.extend(songs)
            maps += n
            errors += e
        extra = dict(lazer=str(source), lazerSongs=len(rows)-initial, lazerSkipped=skipped)
        folders.extend(additions)
    link_versions(rows, stage)
    if stage:
        stage('duration', 0, len(rows))
    index_durations(rows, stage)
    if stage:
        stage('save', len(rows), len(rows))
    for row in rows:
        audio=row['audio']
        row['format']=audio.split('.')[-1].upper().replace('727','OGG')
        row['audio']=Path(audio).as_uri()
        row['cover']=Path(row['bg']).as_uri() if row['bg'] else ''
        del row['bg']
    mark_copies(rows)
    retain_copy_ids(rows)
    result = dict(root=str(stable or ''),schema=INDEX_VERSION,**extra,copiesChecked=True,songs=rows,maps=maps,errors=errors,folders=len(folders))
    tmp = INDEX.with_suffix('.tmp')
    tmp.write_text('window.osuLibrary='+json.dumps(result,ensure_ascii=False),encoding='utf8')
    try:
        if not all(audio_exists(row) for row in rows):
            raise FileNotFoundError('扫描期间音频文件发生变化')
        tmp.replace(INDEX)
    except OSError:
        tmp.unlink(missing_ok=True)
        raise
    if previous or source:
        try:
            lazer.release(CACHE/'lazer', set(additions))
        except (OSError, RuntimeError):
            pass  # The new index has already been committed.
    return result

if __name__=='__main__':
    if not prepare():
        raise SystemExit('未选择谱面文件夹，未修改曲库。')
    lib=scan(lambda i,n: print(f'Indexing {i} / {n}',flush=True) if i%500==0 else None)
    print(len(lib['songs']), 'tracks indexed.')
