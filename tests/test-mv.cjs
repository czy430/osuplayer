const assert=require('node:assert/strict')
const fs=require('node:fs')
const vm=require('node:vm')
const {gunzipSync}=require('node:zlib')
const {fileURLToPath}=require('node:url')
const context=vm.createContext({window:{},setTimeout})
const run=s=>vm.runInContext(s,context)
for(const f of ['.cache/library.js','web/storyboard.js'])run(fs.readFileSync(f,'utf8'))
const engine=run('Storyboard')
async function test(){
 const [obj]=await engine.parse(String.raw`$file=hello world
Animation,Foreground,Centre,"fx\$file.png",320,240,3,100,LoopForever
 F,0,0,1000,0,1
 M,0,0,1000,0,0,320,240
 L,100,3
  R,0,0,200,0,2
 P,0,0,1000,A`,'file:///D:/Songs/')
 assert.equal(engine.frame(obj,450),'file:///D:/Songs/fx/hello%20world1.png')
 assert.equal(engine.state(obj,500).F[0],.5)
 assert.equal(engine.state(obj,450).R[0],1.5)
 assert.equal(engine.state(obj,500).M[0],160)
 assert.equal(engine.state(obj,500).PA,true)
 assert.equal(engine.state(obj,100).M[0],32)
 const tracks=context.window.osuLibrary.songs.flatMap(s=>[s,...s.alternates||[]])
 let count=0,draws=0
 const ctx={setTransform(){},clearRect(){},save(){},restore(){},rotate(){},scale(){},translate(){},drawImage(){draws++},beginPath(){},rect(){},clip(){},fillRect(){}}
 context.Image=class{naturalWidth=32;naturalHeight=32}
 const canvas={width:1280,height:720,getContext:()=>ctx}
 context.document={createElement:()=>canvas}
 const seen=new Set()
 for(const track of tracks){
  for(const mv of track.mv||[]){
   if(mv.video)assert.ok(fs.existsSync(fileURLToPath(mv.video)))
   for(const key of mv.sb||[]){
    const path='.cache/mv/'+key+'.js'
    assert.ok(fs.existsSync(path))
    if(seen.has(key)||count>=30)continue
    seen.add(key)
    const encoded=fs.readFileSync(path,'ascii').split('"')[3]
    const sprites=await engine.parse(gunzipSync(Buffer.from(encoded,'base64')).toString(),mv.base)
    if(!sprites.length){console.log('Empty',key);continue}
    const render=engine.scene(sprites,canvas,mv.wide)
    for(const time of [0,30000,12000,60000,500])render(time)
    const available=sprites.some(s=>fs.existsSync(fileURLToPath(engine.frame(s,s.start))))
    assert.ok(available,key+' has no images')
    count++
   }
  }
 }
 console.log('Storyboard samples',count,'draw calls',draws)
 assert.ok(count&&draws)
}
test().catch(err=>{console.error(err);process.exitCode=1})
