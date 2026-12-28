const assert=require('node:assert/strict')
const fs=require('node:fs'),vm=require('node:vm')
const elements={},sent=[],scripts=[],events=[]
const $=id=>elements[id]??={replaceChildren(...nodes){this.nodes=nodes}}
let socket,loads=0
const prefs={}
vm.runInNewContext(fs.readFileSync('web/imports.js','utf8'),{
 $,prefs,window:{videoBridge:{},addEventListener(){},dispatchEvent:e=>events.push(e.type)},
 WebSocket:class{constructor(){socket=this;this.readyState=1} send(msg){sent.push(msg)}},
 document:{createElement:()=>({remove(){}}),head:{append:s=>scripts.push(s)}},
 Event,load:()=>loads++,toast(){},setTimeout(){},clearTimeout(){}
})
socket.onopen()
assert.deepEqual(sent,['imports:status'])
const state={busy:false,folder:'Downloads',status:'',log:[],revision:0}
function update(){socket.onmessage({data:JSON.stringify(state)})}
update()
assert.equal(scripts.length,0)
$('scanPackages').onclick()
assert.equal(sent.at(-1),'imports:scan')
assert.equal($('scanPackages').disabled,true)
state.busy=true
update()
assert.equal(scripts.length,0)
state.busy=false
state.revision=1
update()
assert.equal(scripts.length,1)
scripts[0].onload()
update()
assert.equal(loads,1)
assert.deepEqual(events,['libraryupdated'])
assert.equal($('scanPackages').disabled,false)
assert.equal($('keepPackages').checked,false)
$('keepPackages').checked=true
$('keepPackages').onchange()
assert.match($('cataloguePolicy').textContent,/保留/)
assert.equal(prefs.keepPackages,'1')
$('catalogueImport').onclick()
assert.equal(sent.at(-1),'imports:scan-keep')
assert.equal($('keepPackages').disabled,true)
assert.equal($('scanPackages').disabled,true)
assert.equal($('changeSongs').disabled,true)
state.songs='Songs'
state.status='Ready'
update()
assert.equal($('catalogueImportStatus').textContent,'Ready')
assert.equal($('songsFolder').textContent,'Songs')
$('changeSongs').onclick()
assert.equal(sent.at(-1),'imports:songs')
update()
$('changeDownloads').onclick()
assert.equal(sent.at(-1),'imports:downloads')
update()
$('refresh').onclick()
assert.equal(sent.at(-1),'imports:rebuild')
assert.equal($('refresh').disabled,true)
assert.equal($('catalogueImport').disabled,true)
state.revision=2
update()
scripts[1].onload()
assert.equal(loads,2)
assert.equal($('refresh').disabled,false)

assert.equal($('lazerFolder').textContent,'未检测到')
$('changeLazer').onclick()
assert.equal(sent.at(-1),'imports:lazer')
state.lazer='LazerData'
state.songs=''
update()
assert.equal($('songsFolder').textContent,'未检测到')
assert.equal($('lazerFolder').textContent,'LazerData')
assert.equal($('changeLazer').disabled,false)
