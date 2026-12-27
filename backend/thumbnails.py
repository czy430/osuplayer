"""Small, reusable song-list images. Never modify beatmap assets."""
import hashlib
from pathlib import Path
from urllib.request import url2pathname

from . import library


def thumbnail(url):
    import cv2
    import numpy as np

    try:
        path = Path(url2pathname(url[5:])).resolve(strict=True)
        if not path.is_relative_to(library.ROOT_REAL) or path.suffix.lower() not in library.IMAGE:
            return b''
        stat = path.stat()
        key = hashlib.sha256(f'{url}:{stat.st_size}:{stat.st_mtime_ns}'.encode()).hexdigest()
        folder = library.CACHE / 'thumbs'
        target = folder / (key + '.jpg')
        if target.is_file():
            return target.read_bytes()
        # Decode JPEG at reduced resolution before the final area resample.
        raw = np.frombuffer(path.read_bytes(), dtype=np.uint8)
        flag = cv2.IMREAD_REDUCED_COLOR_4 if raw[:2].tobytes() == b'\xff\xd8' else cv2.IMREAD_COLOR
        image = cv2.imdecode(raw, flag)
        if image is None:
            return b''
        h, w = image.shape[:2]
        scale = min(192/w, 128/h, 1)
        if scale < 1:
            image = cv2.resize(image, (max(1, round(w*scale)), max(1, round(h*scale))),
                               interpolation=cv2.INTER_AREA)
        ok, encoded = cv2.imencode('.jpg', image, [cv2.IMWRITE_JPEG_QUALITY, 82])
        if not ok:
            return b''
        data = encoded.tobytes()
        folder.mkdir(exist_ok=True)
        temp = target.with_suffix('.tmp')
        temp.write_bytes(data)
        temp.replace(target)
        return data
    except (OSError, ValueError, RuntimeError, cv2.error):
        return b''
