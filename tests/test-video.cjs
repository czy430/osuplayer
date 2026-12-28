const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict')
const sockets=[],frames=[],errors=[]
class Socket{
 constructor(){sockets.push(this);this.sent=[];this.readyState=0}
 send(message){this.sent.push(message)}
 open(){this.readyState=1;this.onopen()}
 close(){this.readyState=3;this.onclose?.()}
 frame(data){return this.onmessage({data})}
}
const window={mvDecoder:'ws://127.0.0.1:1234/'+'a'.repeat(48),addEventListener(){}}
const canvas={getContext:()=>({drawImage:image=>frames.push(image.id)})}
const ctx={window,WebSocket:Socket,createImageBitmap:async id=>({width:1280,height:720,id,close(){}})}
vm.runInNewContext(fs.readFileSync('web/video.js','utf8'),ctx)
async function test(){
 const source='file:///clip.avi'
 const player=window.videoBridge.open(source,canvas,m=>errors.push(m))
 const sock=sockets.at(-1)
 player.sync(-2);sock.open()
 assert.deepEqual(sock.sent,['video:'+source])
 await sock.frame('fps:30')
 player.sync(0)
 await sock.frame(0)
 assert.equal(canvas.hidden,false)
 player.sync(0)
 assert.equal(sock.sent.length,2)
 player.sync(1.5)
 assert.equal(sock.sent.at(-1),'45')
 player.sync(10)
 await sock.frame(45)
 assert.equal(sock.sent.at(-1),'300')
 assert.deepEqual(frames,[0])
 await sock.frame(300)
 assert.deepEqual(frames,[0,300])
 player.sync(120);await sock.frame('end')
 assert.equal(canvas.hidden,true)
 player.sync(9);await sock.frame(270)
 assert.equal(canvas.hidden,false)
 player.sync(20)
 player.close()
 await sock.frame(600)
 assert.deepEqual(frames,[0,300,270])
 assert.equal(canvas.hidden,true)
 assert.equal(sock.readyState,3)
 assert.equal(errors.length,0)
 const fast=window.videoBridge.open(source,canvas,m=>errors.push(m))
 const stream=sockets.at(-1)
 fast.sync(1.5);stream.open()
 await stream.frame('fps:60')
 assert.equal(stream.sent.at(-1),'90')
 const ready=new Map()
 ctx.createImageBitmap=id=>new Promise(resolve=>ready.set(id,()=>resolve({width:640,height:480,id,close(){}})))
 const first=stream.frame(90)
 fast.sync(1.517)
 assert.equal(stream.sent.at(-1),'91')
 const second=stream.frame(91)
 ready.get(91)();await second
 ready.get(90)();await first
 assert.equal(fast.frameIndex,91)
 assert.equal(frames.at(-1),91)
 fast.close()
 console.log('Video offset, pause, rate, seek, end, replay and stale frame cleanup passed.')
}
test().catch(e=>{console.error(e);process.exitCode=1})
