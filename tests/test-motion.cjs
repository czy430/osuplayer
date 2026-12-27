const assert=require('node:assert/strict')
const fs=require('node:fs'),vm=require('node:vm')
const elements={},moves=[]
function element(top=0){
 return {getBoundingClientRect:()=>({top}),animate(frames,options){
  const move={target:this,frames,options,cancel(){this.cancelled=true}}
  moves.push(move)
  return move
 }}
}
const $=id=>elements[id]??=element()
Object.assign($('list'),{clientHeight:168,scrollTop:0})
const rows=[element(),element(),element()]
const context={window:{},$,height:84,edge:0,displayRows:[{}, {}, {}],view:[1,2,3],
 renderedRows:new Map(rows.entries()),motionAllowed:()=>true}
vm.runInNewContext(fs.readFileSync('web/motion.js','utf8'),context)
const motion=context.window.uiMotion
motion.transition(()=>context.displayRows.reverse())
assert.equal(moves.length,1)
assert.equal(moves[0].target,rows[0])
motion.tabChange(()=>{}, {offsetLeft:100},{offsetLeft:0})
assert.ok(moves[0].cancelled)
assert.equal(moves[1].frames[0].translate,'-22px 0px')
assert.ok(moves.every(m=>m.target!==rows[2]&&m.options.fill==='backwards'&&m.frames.every(f=>f.opacity!==0)))
const container={children:[element(20),element(85)]}
motion.swap(container,0,1,()=>true)
assert.equal(moves.at(-2).frames[0].translate,'0 -65px')
assert.equal(moves.at(-1).frames[0].translate,'0 65px')
const count=moves.length
context.motionAllowed=()=>false
let updates=0
motion.swap(container,0,1,()=>++updates)
motion.tabChange(()=>++updates,{offsetLeft:0},{offsetLeft:50})
motion.track(1)
assert.equal(updates,2)
assert.equal(moves.length,count)

const events={},frames=[]
const nav={querySelector:()=>null,parentElement:element()}
$('all').parentElement=nav
$('mvStage').hidden=true
const win={innerWidth:1200,innerHeight:800,addEventListener:(key,fn)=>events[key]=fn,
 requestAnimationFrame:fn=>frames.push(fn)}
const doc={body:{classList:{contains:()=>false}},addEventListener:win.addEventListener}
const resizeContext={window:win,document:doc,$,motionAllowed:()=>true}
vm.runInNewContext(fs.readFileSync('web/motion.js','utf8'),resizeContext)
win.innerWidth+=4
events.resize()
frames.shift()()
assert.equal(moves.length,count)
win.innerWidth=2560
win.innerHeight=1400
events.resize()
events.resize()
assert.equal(frames.length,1)
frames.shift()()
assert.equal(moves.length,count+4)
doc.fullscreenElement={}
assert.equal(events.fullscreenchange,undefined)
win.innerHeight+=40
events.resize()
frames.shift()()
assert.equal(moves.length,count+8)
assert.ok(moves[count].cancelled)
$('mvStage').hidden=false
win.innerWidth=1200
events.resize()
frames.shift()()
assert.equal(moves.at(-1).target,$('mvScreen'))
assert.ok(moves.slice(count).every(m=>m.frames.at(-1).transform==='none'&&!('opacity' in m.frames[0])))
resizeContext.motionAllowed=()=>false
doc.fullscreenElement=null
win.innerHeight-=40
events.resize()
frames.shift()()
assert.equal(moves.length,count+9)
