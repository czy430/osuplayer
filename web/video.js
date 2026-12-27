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
    if(closed||inFlight||socket.readyState!==1||wanted<0||wanted>=end||wanted===displayed)return
    requested=wanted
    inFlight=true
    socket.send(String(requested))
   }
   socket.onopen=()=>{
    if(closed)return
    socket.send(source)
    request()
   }
   socket.onclose=()=>fail('本地解码器未连接，请重新运行 osu-player.cmd')
   socket.onmessage=async event=>{
    if(closed)return
    if(event.data==='error')return fail('本地解码失败，请检查视频文件和 FFmpeg')
    if(event.data==='end'){
     end=requested
     inFlight=false
     if(wanted>=end)canvas.hidden=true
     request()
     return
    }
    try{
     const image=await createImageBitmap(event.data)
     if(!closed&&wanted>=0&&wanted<end&&Math.abs(wanted-requested)<=12){
      if(canvas.width!==image.width||canvas.height!==image.height){
       canvas.width=image.width
       canvas.height=image.height
      }
      ctx.drawImage(image,0,0)
      canvas.hidden=false
      displayed=requested
     }
     image.close()
    }catch{
     fail('浏览器无法显示解码画面')
     return
    }
    inFlight=false
    request()
   }
   function sync(seconds){
    if(closed||!Number.isFinite(seconds))return
    wanted=Math.floor(seconds*30)
    if(wanted<0||wanted>=end){
     canvas.hidden=true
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
