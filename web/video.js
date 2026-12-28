// Only the local launcher supplies a short-lived endpoint. The video layer
// sits under the storyboard canvas; audio remains the sole playback clock.
if(/^ws:\/\/127\.0\.0\.1:\d+\/[a-f0-9]{48}$/.test(window.mvDecoder)){
 window.videoBridge=(()=>{
  const url=window.mvDecoder
  // Keep the decoder available during audio-only playback.
  const session=new WebSocket(url)
  window.addEventListener('pagehide',e=>{if(!e.persisted)session.close()})
  function open(source,canvas,onFailure){
   const socket=new WebSocket(url)
   const ctx=canvas.getContext('2d',{alpha:false})
   let closed=false,inFlight=false,wanted=-1,requested=-1,displayed=-1,end=Infinity
   let fps=0,clock=-1,sequence=0,shown=0
   const pending=new Set()
   canvas.hidden=true
   function close(){
    if(closed)return
    closed=true
    socket.close()
    canvas.hidden=true
    canvas.width=canvas.height=1
   }
   function fail(message){
    if(closed)return
    close()
    onFailure(message)
   }
   function request(){
    if(closed||!fps||inFlight||pending.size>=2||socket.readyState!==1||wanted<0||wanted>=end||wanted===displayed||pending.has(wanted))return
    requested=wanted
    inFlight=true
    socket.send(String(requested))
   }
   socket.onopen=()=>{
    if(closed)return
    socket.send('video:'+source)
   }
   socket.onclose=()=>fail('本地解码器未连接，请重新运行 osu-player.cmd')
   socket.onmessage=async event=>{
    if(closed)return
    if(typeof event.data==='string'&&event.data.startsWith('fps:')){
     fps=Number(event.data.slice(4))
     if(!(fps>=1&&fps<=60))return fail('视频帧率无效')
     sync(clock)
     return
    }
    if(event.data==='error')return fail('本地解码失败，请检查视频文件和 FFmpeg')
    if(event.data==='end'){
     end=requested
     inFlight=false
     if(wanted>=end)canvas.hidden=true
     request()
     return
    }
    // Overlap the next frame request with JPEG decoding. Never present an
    // older bitmap after a newer one has finished decoding.
    const index=requested,serial=++sequence
    inFlight=false
    pending.add(index)
    request()
    try{
     const image=await createImageBitmap(event.data)
     if(!closed&&serial>shown&&wanted>=0&&wanted<end&&Math.abs(wanted-index)<=fps*.4){
      if(canvas.width!==image.width||canvas.height!==image.height){
       canvas.width=image.width
       canvas.height=image.height
      }
      ctx.drawImage(image,0,0)
      if(canvas.hidden)canvas.hidden=false
      displayed=index
      shown=serial
     }
     image.close()
    }catch{
     fail('浏览器无法显示解码画面')
     return
    }
    pending.delete(index)
    request()
   }
   function sync(seconds){
    if(closed||!Number.isFinite(seconds))return
    clock=seconds
    if(!fps)return
    wanted=Math.floor(seconds*fps)
    if(wanted<0||wanted>=end){
     if(!canvas.hidden)canvas.hidden=true
     displayed=-1
     return
    }
    request()
   }
   return {sync,close,get frameIndex(){return displayed}}
  }
  return {open,session}
 })()
}
