"""Run an isolated WebGL2 pixel test with a synthetic grayscale source in Edge."""
import base64
import json
import struct
from pathlib import Path
import subprocess
import tempfile

# Pack weights to keep the synthetic data URL under the Windows command-line limit.
def packed_weight_script(file, name):
    data = json.loads(Path(file).read_text('ascii').split('=',1)[1].strip().rstrip(';'))
    fields = {}
    for key, values in data.items():
        raw = struct.pack('<' + 'f'*len(values), *values)
        fields[key] = base64.b64encode(raw).decode()
    return f'window.{name}={json.dumps(fields)};for(const k in {name}) {name}[k]=new Float32Array(Uint8Array.from(atob({name}[k]),s=>s.charCodeAt(0)).buffer);'

code = """
const elements={}, prefs={}
const $=id=>elements[id]??=document.createElement(id==='srVideo'?'canvas':'div')
try{
""" + packed_weight_script('web/sr/sr-weights.js','srWeights') + packed_weight_script('web/sr/sr-hq.js','srHQ') + Path('web/sr/super-resolution.js').read_text('utf8') + """
const source=document.createElement('canvas')
source.width=7
source.height=5
const ctx=source.getContext('2d')
const luma=(x,y)=>(Math.max(0,Math.min(6,x))*37+Math.max(0,Math.min(4,y))*59)%256/255
for(let y=0;y<5;y++)for(let x=0;x<7;x++){
 const v=Math.round(luma(x,y)*255)
 ctx.fillStyle='rgb('+[v,v,v].join(',')+')'
 ctx.fillRect(x,y,1,1)
}
const dest=$('srVideo'), draw=createSuperResolution(dest,srWeights)
for(const hq of [false,true,true,false]){
draw(source,7,5,hq)
if(dest.width!==14||dest.height!==10)throw Error('Wrong dimensions')
const gl=dest.getContext('webgl2')
const bytes=new Uint8Array(14*10*4)
gl.readPixels(0,0,14,10,gl.RGBA,gl.UNSIGNED_BYTE,bytes)
const {input,bias,output,offset,hidden,hiddenBias}=hq?srHQ:srWeights
const side=hq?5:3,r=side>>1
function layer(x,w,b){
 return Array.from(b,(v,i)=>Math.max(0,x.reduce((sum,p,j)=>sum+p*w[i*x.length+j],v)))
}
for(let y=0;y<10;y++)for(let x=0;x<14;x++){
 const phase=x%2+2*(y%2)
 const patch=Array.from({length:side*side},(_,i)=>luma((x>>1)+i%side-r,(y>>1)+Math.floor(i/side)-r))
 const center=patch[patch.length>>1]
 let h=layer(patch.map(p=>p-center),input,bias)
 if(hq)h=layer(h,hidden,hiddenBias)
 let result=h.reduce((sum,p,i)=>sum+p*output[phase*h.length+i],center-offset[phase])
 if(hq){
  const slope=(patch[13]-patch[11])*(x%2?1:-1)+(patch[17]-patch[7])*(y%2?1:-1)
  result=(result+center+slope/8)/2
 }
 const expected=Math.min(Math.max(...patch),Math.max(Math.min(...patch),result))*255
 const actual=bytes[((9-y)*14+x)*4]
 if(Math.abs(actual-expected)>2)throw Error([x,y,actual,expected].join(','))
}
}
document.title='SR-PASS'
}catch(e){document.title='FAIL '+e.message}
"""
url = 'data:text/html;base64,' + base64.b64encode(('<title>test</title><script>'+code+'</script>').encode()).decode()
assert len(url)<32000,len(url)
with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as profile:
    edge = r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
    result = subprocess.run([edge, '--headless','--no-first-run','--no-default-browser-check',
                             '--disable-background-networking', '--user-data-dir='+profile,
                             '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
                             '--dump-dom',url], capture_output=True, timeout=35,
                             creationflags=subprocess.CREATE_NO_WINDOW)
    print(result.stdout[:260])
    if b'<title>SR-PASS</title>' not in result.stdout:
        print(result.stderr[-400:])
        raise SystemExit(1)
