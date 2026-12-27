"""Optional offline comparison of two SR models. Only print aggregate frame metrics."""
import json
from pathlib import Path
from urllib.request import url2pathname

import cv2
import numpy as np

from backend.video_bridge import catalog


def model(path):
    data = json.loads(Path(path).read_text().split('=',1)[1].strip().rstrip(';'))
    return {k: np.array(v,dtype='f') for k,v in data.items()}


def predict(p,m):
    center = p[:,p.shape[1]//2:p.shape[1]//2+1]
    a = np.maximum((p-center) @ m['input'].reshape(-1,p.shape[1]).T + m['bias'],0)
    if 'hidden' in m:
        a = np.maximum(a @ m['hidden'].reshape(12,24).T + m['hiddenBias'],0)
    out = center + a @ m['output'].reshape(4,-1).T - m['offset']
    if 'hidden' in m:
        slope = (p[:,13:14]-p[:,11:12])*np.array([-1,1,-1,1],dtype='f')
        slope += (p[:,17:18]-p[:,7:8])*np.array([-1,-1,1,1],dtype='f')
        out = .5*(out+center+slope/8)
    out = np.clip(out,p.min(1,keepdims=True),p.max(1,keepdims=True))
    return np.round(out*255)/255


def compare(start=0,stride=48):
    a,b = model('web/sr/sr-weights.js'),model('web/sr/sr-hq.js')
    scores = []
    for uri in sorted(catalog())[start::stride]:
        cap = cv2.VideoCapture(url2pathname(uri[5:]),cv2.CAP_FFMPEG)
        cap.set(cv2.CAP_PROP_POS_FRAMES,cap.get(cv2.CAP_PROP_FRAME_COUNT)*.37)
        ok,f = cap.read()
        cap.release()
        if not ok:
            continue
        v = cv2.cvtColor(f,cv2.COLOR_BGR2GRAY).astype('f')/255
        if v.std()<.05:
            continue
        h,w = np.array(v.shape)//2
        y = v[:h*2,:w*2].reshape(h,2,w,2).transpose(0,2,1,3).reshape(h,w,4)
        low = np.round(y.mean(2)*255)/255
        p = np.lib.stride_tricks.sliding_window_view(low,(5,5))[::5,::5].reshape(-1,5,5)
        y = y[2:-2:5,2:-2:5].reshape(-1,4)
        results = predict(p[:,1:4,1:4].reshape(-1,9),a),predict(p.reshape(-1,25),b)
        scores.append([np.mean((r-y)**2) for r in results])
    if not scores:
        raise RuntimeError('No usable video frames in this library')
    s = np.array(scores)
    print('frames',len(s),'better',(s[:,0]>s[:,1]).sum(),'PSNR mean',(-10*np.log10(s)).mean(0))


if __name__=='__main__':
    compare()
