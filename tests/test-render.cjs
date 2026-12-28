const assert=require('node:assert/strict')
const fs=require('node:fs')
const vm=require('node:vm')
const {gunzipSync}=require('node:zlib')
const {fileURLToPath}=require('node:url')
const scope=vm.createContext({setTimeout,window:{},performance})
const run=code=>vm.runInContext(code,scope)
for(const f of ['.cache/library.js','web/storyboard.js'])run(fs.readFileSync(f,'utf8'))
const engine=run('Storyboard')
const clips=scope.window.osuLibrary.songs.flatMap(s=>[s,...s.alternates||[]]).filter(s=>s.Title==='Echoes of Memoria').flatMap(s=>s.mv||[])
const clip=clips.find(x=>x.label==='Hypermnesia')
function mockCanvas(){
 const surface={width:1280,height:720,draws:[],clears:0}
 let sx=1,sy=1,stack=[]
 const ctx={
  save(){stack.push([sx,sy])},restore(){[sx,sy]=stack.pop()},
  setTransform(){sx=sy=1},translate(){},rotate(){},scale(x,y){sx*=x;sy*=y},
  clearRect(){surface.draws=[];surface.clears++},
  drawImage(img,x,y){surface.draws.push({src:img.src,cx:sx*(x+img.naturalWidth/2),cy:sy*(y+img.naturalHeight/2)})}
 }
 surface.getContext=()=>ctx
 return surface
}
async function test(){
 const [loop]=await engine.parse('Sprite,Foreground,Centre,"x.png",320,240\n L,0,8\n  F,0,3404,3728,1,0\n F,0,5996,,0,1\n S,0,5996,6500,1','')
 assert.equal(loop.start,3404)
 assert.equal(loop.loops[0].end,5996)
 assert.equal(engine.state(loop,3890).F[0],.5)
 assert.equal(engine.state(loop,5996).F[0],1)
 const [steps]=await engine.parse('Sprite,Foreground,Centre,"x.png",0,0\n F,0,0,100,0,1,0,1','')
 assert.equal(steps.end,300)
 assert.equal(engine.state(steps,125).F[0],.75)
 if(!clip)throw Error('Hypermnesia storyboard unavailable')
 const sprites=[]
 for(const key of clip.sb){
  const encoded=fs.readFileSync('.cache/mv/'+key+'.js','ascii').split('"')[3]
  sprites.push(...await engine.parse(gunzipSync(Buffer.from(encoded,'base64')).toString(),clip.base))
 }
 const corners=sprites.filter(s=>s.start<=216842&&s.end>216842&&s.path.includes('blur-30x1400y160'))
 assert.equal(corners.length,4)
 const person=sprites.find(s=>s.start<=236768&&s.end>236768&&s.frames===300&&s.path.includes('s1_00'))
 assert.ok(person)
 const queued=new Map()
 scope.Image=class {
  set src(url){
   this.url=url
   const file=fs.openSync(fileURLToPath(url),'r')
   const header=Buffer.alloc(24)
   fs.readSync(file,header,0,24,0)
   fs.closeSync(file)
   this.naturalWidth=header.readUInt32BE(16)
   this.naturalHeight=header.readUInt32BE(20)
  }
  get src(){return this.url}
  decode(){return new Promise(resolve=>queued.set(this.src,resolve))}
 }
 const canvas=mockCanvas()
 const draw=engine.scene([...corners,person],canvas,true)
 draw(216842)
 assert.equal(canvas.clears,0)
 for(const resolve of queued.values())resolve()
 await Promise.resolve()
 draw(216842)
 const quadrants=canvas.draws.map(d=>[Math.sign(d.cx),Math.sign(d.cy)].join(',')).sort()
 assert.deepEqual(quadrants,['-1,-1','-1,1','1,-1','1,1'])
 const path=n=>engine.frame(person,person.start+n*33)
 assert.equal(engine.frame(person,236768),path(13))
 draw(236735)
 assert.equal(canvas.clears,1)
 for(let i=12;i<=42;i++)assert.ok(queued.has(path(i)))
 queued.get(path(12))()
 await Promise.resolve()
 draw(236735)
 assert.equal(canvas.draws[0].src,path(12))
 draw(236768)
 assert.equal(canvas.draws[0].src,path(12),'hold frame while next is decoding')
 queued.get(path(13))()
 await Promise.resolve()
 draw(236768)
 assert.equal(canvas.draws[0].src,path(13))
 for(let i=14;i<=312;i++){
  const time=person.start+i*33+1
  assert.ok(queued.has(path(i)),'frame was not prefetched '+i)
  if(i%7===0){
   draw(time)
   assert.equal(canvas.draws.length,1)
  }
  queued.get(path(i))()
  await Promise.resolve()
  draw(time)
  assert.equal(canvas.draws[0].src,path(i))
 }
 draw(216842)
 assert.ok(canvas.draws.length>0,'seek should preserve the last complete picture')
 queued.get(corners[0].path)()
 await Promise.resolve()
 draw(216842)
 assert.equal(canvas.draws.length,4)
 Object.assign(scope.window,{innerWidth:1366,innerHeight:843,devicePixelRatio:1.5})
 draw(216842)
 assert.deepEqual([canvas.width,canvas.height],[2048,1152])
 assert.equal(canvas.draws.length,4)
 Object.assign(scope.window,{innerWidth:2560,innerHeight:1440})
 draw(216842)
 assert.deepEqual([canvas.width,canvas.height],[3840,2160])
 const clears=canvas.clears
 draw(216842)
 assert.equal(canvas.clears,clears)
 scope.window.devicePixelRatio=2
 draw(216842)
 assert.deepEqual([canvas.width,canvas.height],[3840,2160])
 const still=mockCanvas()
 const renderStill=engine.scene([{...person,tracks:{},loops:[]}],still,true)
 renderStill(236735)
 queued.get(path(12))()
 await Promise.resolve()
 renderStill(236735)
 assert.equal(still.draws.length,1)
 const held=still.clears
 renderStill(236736)
 assert.equal(still.clears,held,'unchanged animation frames reuse the canvas')
 console.log('Hypermnesia: four quadrants at 216842, delayed decode at 236768, 300-frame loop, backward seek passed.')
}
test().catch(err=>{console.error(err);process.exitCode=1})
