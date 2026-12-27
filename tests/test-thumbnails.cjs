const assert=require('node:assert/strict')
const vm=require('node:vm')
const fs=require('node:fs')
const sent=[],released=[]
let socket
const window={mvDecoder:'ws://127.0.0.1:1234/'+'a'.repeat(48),addEventListener(){},
 osuLibrary:{songs:[{cover:'first'},{cover:'second',backgrounds:[{url:'alternate'}]}]}}
class WebSocket{
 constructor(){socket=this;this.readyState=1}
 send(message){sent.push(message)}
}
vm.runInNewContext(fs.readFileSync('web/thumbnails.js','utf8'),{window,WebSocket,
 URL:{createObjectURL:()=> 'blob:'+sent.length,revokeObjectURL:url=>released.push(url)}})
const images=window.listImages
const reply=()=>socket.onmessage({data:new Blob(['jpeg'])})
images.reset()
const row={},duplicate={}
images.bind(row,'second')
images.bind(duplicate,'second')
images.pump()
assert.deepEqual(sent,['thumb:second'])
assert.equal(row.src,undefined)
reply()
assert.equal(row.src,'blob:1')
assert.equal(duplicate.src,row.src)
assert.equal(sent.at(-1),'thumb:first')
images.begin()
const reused={}
images.bind(reused,'second')
assert.equal(reused.src,row.src)
reply()
assert.equal(sent.at(-1),'thumb:alternate')
images.reset()
images.begin()
const updated={}
images.bind(updated,'alternate')
reply()
assert.equal(updated.src,undefined)
assert.deepEqual(released,['blob:1','blob:2'])
reply()
assert.equal(updated.src,'blob:4')
socket.onclose()
const fallback={}
images.bind(fallback,'first')
assert.equal(fallback.src,'first')
console.log('Thumbnail priority, deduplication, cache, refresh and offline fallback passed.')
