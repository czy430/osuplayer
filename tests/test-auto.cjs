const assert=require('node:assert/strict')
const fs=require('node:fs'),vm=require('node:vm')
const env={window:{},Image:class{},devicePixelRatio:1.5}
vm.runInNewContext(fs.readFileSync('web/auto-render.js','utf8'),env)
const {path,position,prepare,scene,target,upper}=env.window.AutoRender
const {startTime}=env.window.AutoRender
// The approach clock starts after the entrance, even if the first hit is at zero.
for(const [time,ar,begin] of [[0,10,-450],[60,5,-1140],[300,9,-300],[2500,5,0]]){
 const first={t:time,end:time,x:64,y:80,kind:1}
 assert.equal(startTime(first,ar),begin)
 assert.equal(target([first],begin).x,256)
 assert.equal(target([first],time-180).x,160)
 assert.equal(target([first],time).x,64)
}
// Dense, piecewise-linear Bezier sliders must follow bends past node 512.
const bends=Array.from({length:375},(_,i)=>['200:100','200:200','100:200','100:100'][i%4])
const dense=path({x:100,y:100,curve:'B|'+bends.flatMap(p=>[p,p]).join('|'),length:37500})
assert.equal(dense.at(1).x,100)
assert.equal(dense.at(1).y,200)
assert.ok(dense.points.every(p=>p.x>=100&&p.x<=200&&p.y>=100&&p.y<=200))
for(const curve of ['L|200:0','B|50:100|100:0','P|50:50|100:0','C|50:50|100:0']){
 const o={x:0,y:0,t:100,end:1100,curve,length:100,repeats:2}
 o.path=path(o)
 const end=position(o,600)
 assert.ok(Math.hypot(end.x,end.y)>30)
 assert.ok(Math.abs(position(o,1100).x)<.001)
 assert.ok(Math.abs(position(o,350).y-position(o,850).y)<.001)
}
{
 const chart={mode:0,ar:6,cs:4,colours:[],images:{},objects:[
  {kind:1,t:100,end:100,x:0,y:0,flags:0},
  {kind:2,t:200,end:1200,x:100,y:80,curve:'B|100:170|300:200',length:200,repeats:2,flags:4},
  {kind:8,t:1600,end:2000,x:256,y:192,flags:0},
  {kind:1,t:2300,end:2300,x:511,y:0,flags:0}
 ]}
 for(const o of chart.objects)o.hits=Array.from({length:o.repeats+1||1},()=>[60,['normal-hitnormal']])
 const {items,events}=prepare(chart)
 assert.ok(events.length>=6)
 assert.ok(upper(events,150)===1)
 let pixels=0
 const ctx=new Proxy({},{get:(obj,key)=>obj[key]||((...args)=>{
  for(const v of args)if(typeof v==='number')assert.ok(Number.isFinite(v))
  if(['fill','stroke','fillRect'].includes(key))pixels++
 })})
 const canvas={clientWidth:1280,clientHeight:720,getContext:()=>ctx}
 const draw=scene(canvas,chart,items)
 for(const t of [0,100,2350,2600,500,1780,10000,0]){
  draw(t);assert.ok(Number.isFinite(target(items,t).x))
 }
 assert.ok(pixels>0)
 assert.equal(canvas.width,1920)
}
console.log('Standard Auto, seek, paths, silent skin fallback and high DPI passed.')

// Deliberately overlap the next circle and the active slider.
env.Image=class{set src(value){this.name=value;this.onload()}}
const textures=['hitcircle','hitcircleoverlay','approachcircle','reversearrow','sliderb0','sliderfollowcircle','cursor','sliderscorepoint']
const standard={mode:0,ar:5,cs:4,colours:[],images:Object.fromEntries(textures.map(k=>[k,k])),objects:[
 {kind:2,t:1000,end:2500,x:60,y:90,curve:'L|260:90',length:200,repeats:3,tickDistance:100},
 {kind:1,t:1300,end:1300,x:85,y:90},
 {kind:1,t:1500,end:1500,x:90,y:90}
]}
for(const o of standard.objects)o.hits=Array(4).fill([80,[]])
const prepared=prepare(standard)
const calls=[]
const context=new Proxy({},{get:(obj,key)=>obj[key]||((...args)=>calls.push([key,...args]))})
const render=scene({clientWidth:1024,clientHeight:600,getContext:()=>context},standard,prepared.items,()=>{})
function frame(t){
 calls.length=0;render(t)
 return calls.filter(c=>c[0]==='drawImage').map(c=>c[1].name)
}
const layers=frame(1100)
assert.equal(layers.filter(n=>n==='approachcircle').length,2)
const note=calls.findLastIndex(c=>c[0]==='drawImage'&&c[1].name==='hitcircleoverlay')
assert.ok(note>=0&&calls.findIndex(c=>c[0]==='stroke')>note,'earlier slider body covers later notes')
assert.ok(layers.indexOf('approachcircle')>layers.lastIndexOf('hitcircleoverlay'))
assert.ok(layers.indexOf('approachcircle')>layers.indexOf('sliderb0'))
assert.equal(layers.at(-1),'cursor')
assert.ok(layers.includes('sliderscorepoint'))
assert.ok(!frame(1400).includes('sliderscorepoint'))
assert.ok(frame(1510).includes('reversearrow'))
assert.deepEqual(calls.find(c=>c[0]==='translate'&&c[1]===60),['translate',60,90])
assert.ok(!frame(2250).includes('reversearrow'))
assert.deepEqual(calls.find(c=>c[0]==='moveTo'),['moveTo',60,90])
assert.ok(!frame(2500).includes('sliderb0'))
frame(2570)
assert.deepEqual(calls.find(c=>c[0]==='moveTo'),['moveTo',60,90])
frame(2700)
assert.ok(!calls.some(c=>c[0]==='moveTo'))
assert.deepEqual(frame(1100),layers)
frame(0)
const tip=calls.find(c=>c[0]==='lineTo')
assert.ok(tip[1]>60&&tip[1]<260)

const stacked={mode:0,cs:5,ar:5,stackLeniency:.7,objects:[0,1,2].map(i=>({
 x:160,y:100,t:1000+i*100,end:1000+i*100,kind:1,hits:[[100,[]]]
}))}
const stack=prepare(stacked).items
assert.ok(stack[0].x<stack[1].x&&stack[1].x<stack[2].x)
assert.equal(target(stack,1000).x,stack[0].x)
assert.equal(prepare(stacked).items[0].x,stack[0].x)
assert.equal(stacked.objects[0].x,160)
const tail=prepare({...stacked,objects:[standard.objects[0],{...stacked.objects[0],x:260,y:90,t:2600,end:2600}]}).items
assert.ok(tail[1].x>260)
assert.equal(position(tail[0],2500).x,260)

// A 120px circle and 130px overlay must keep different widths but the same centre.
env.Image=class{set src(name){
 this.name=name
 ;[this.naturalWidth,this.naturalHeight]=name==='circle%402x.png'?[240,240]:
   name==='overlay@2x.png'?[260,260]:[49,54]
 this.onload()
}}
const sample={...standard,images:{hitcircle:'circle%402x.png',hitcircleoverlay:'overlay@2x.png',
 'default-1':'one.png','default-2':'two.png'},overlap:{hitcircle:14},circleDiameter:120}
const head={kind:1,t:1500,end:1500,until:1500,x:256,y:192,index:12,colour:0}
calls.length=0
scene({clientWidth:1024,clientHeight:600,getContext:()=>context},sample,[head])(1250)
const glyphs=calls.filter(c=>c[0]==='drawImage')
const [base,overlay,one,two]=glyphs
const near=(a,b)=>assert.ok(Math.abs(a-b)<.00001)
near(base[4],2*(54.4-4.48*sample.cs))
near(base[4]/overlay[4],120/130)
near(base[2]+base[4]/2,256)
near(overlay[2]+overlay[4]/2,256)
near(one[4]/one[5],49/54)
near(one[5],54*base[4]/120*.82)
near((one[2]+two[2]+two[4])/2,256)
near(one[3]+one[5]/2,192)
near((two[2]-one[2])/one[4],35/49)

// The arrow and tick retain the skin's transparent padding and density.
env.Image=class{set src(name){
 this.name=name
 this.naturalWidth=this.naturalHeight=name==='arrow%402x.png'?356:96
 this.onload()
}}
calls.length=0
scene({clientWidth:1024,clientHeight:600,getContext:()=>context},
 {...sample,images:{reversearrow:'arrow%402x.png',sliderscorepoint:'tick.png'}},prepared.items)(1100)
const textureWidth=name=>calls.find(c=>c[0]==='drawImage'&&c[1].name===name)[4]
near(textureWidth('arrow%402x.png'),base[4]*178/120)
near(textureWidth('tick.png'),base[4]*96/120)

env.Image=class{set src(name){
 this.name=name
 ;[this.naturalWidth,this.naturalHeight]=name==='spinner%402x.png'?[689,689]:
  name==='bg%402x.png'?[1390,150]:name==='fill.png'?[645,50]:[1,1]
 this.onload()
}}
const spin={kind:8,t:1000,end:2000,until:2000,colour:0}
const drawSpin=scene({clientWidth:1024,clientHeight:600,getContext:()=>context},
 {...sample,images:{'spinner-circle':'spinner%402x.png','spinner-approachcircle':'blank.png','spinner-spin':'blank.png'}},[spin])
for(const t of [900,1250,2060,1250]){
 calls.length=0;drawSpin(t)
 const disk=calls.find(c=>c[0]==='drawImage')
 near(disk[4],689/2*600/(768*1.18))
 near(disk[2],-disk[4]/2)
 const angle=calls.find(c=>c[0]==='rotate')[1]
 near(angle,Math.max(0,Math.min(t-1000,1000))*.029)
 near(position(spin,t).x,256+68*Math.cos(angle))
 assert.ok(!calls.some(c=>c[0]==='fillText'))
}

// Trails retain only rendered positions, including across fast jumps.
const hudImage=env.Image
env.Image=class{set src(name){
 this.name=name
 this.naturalWidth=this.naturalHeight=name==='trail%402x.png'?74:55
 this.onload()
}}
const jump=[{...head,x:30,t:0,end:0,until:0},{...head,x:480,t:100,end:100,until:100}]
function makeTrail(long,size=1){
 const images={cursor:'cursor.png',cursortrail:'trail%402x.png'}
 if(long)images.cursormiddle='middle.png'
 const draw=scene({clientWidth:1024,clientHeight:600,getContext:()=>context},
  {...sample,images,cursorSize:size},jump)
 return (t,rate=1,rise=null)=>{
  calls.length=0;draw(t,rate,rise)
  return calls.flatMap((c,i)=>{
   if(c[0]!=='drawImage'||c[1].name!=='trail%402x.png')return []
   near(c[4],37*size)
   return [calls[i-1][1]]
  })
 }
}
const shortTrail=makeTrail(false),longTrail=makeTrail(true)
assert.deepEqual(shortTrail(0),[])
assert.deepEqual(shortTrail(75),[30])
assert.deepEqual(shortTrail(75),[])
assert.equal(calls.length,0,'paused canvas is reused without issuing draw calls')
assert.deepEqual(shortTrail(90),[target(jump,75).x])
assert.deepEqual(shortTrail(200),[])
assert.deepEqual(shortTrail(75),[])
longTrail(75)
assert.deepEqual(longTrail(200),[target(jump,75).x])
assert.equal(calls.findLast(c=>c[0]==='drawImage')[1].name,'middle.png')
assert.equal(longTrail(270).length,0)
const small=makeTrail(false,.5)
small(100,1.5)
assert.deepEqual(small(200,1.5),[])
small(0)
assert.deepEqual(small(75),[30])
const rise=makeTrail(false)
for(const k of [0,.5,1]){
 rise((k-1)*560,1,k)
 const cursor=calls.findLastIndex(c=>c[0]==='drawImage'&&c[1].name==='cursor.png')
 near(calls[cursor-1][1],256)
 near(calls[cursor-1][2],192+300/1.18*(1-k))
 assert.ok(!calls.some(c=>c[0]==='fillText'))
}
assert.equal(target([head],0).x,256)
assert.equal(target([head],0).y,192)

env.Image=hudImage
const hud={}
env.$=id=>hud[id]??={style:{},classList:{toggle(){}},replaceChildren(){},getAttribute(){return '100'}}
vm.runInNewContext(fs.readFileSync('web/auto-hud.js','utf8'),env)
env.window.AutoHud.create({images:{'scorebar-bg':'bg%402x.png','scorebar-colour':'fill.png'}},[])
assert.equal(hud.autoHealth.style.backgroundSize,'100% 100%')
near(parseFloat(hud.autoLife.style.width),64500/695)
near(parseFloat(hud.autoLife.style.height),5000/75)
