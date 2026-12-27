// Keep compressed thumbnails in memory. Only visible rows need decoded pixels.
window.listImages=(()=>{
 if(!/^ws:\/\/127\.0\.0\.1:\d+\/[a-f0-9]{48}$/.test(window.mvDecoder))return
 const socket=new WebSocket(window.mvDecoder)
 const cache=new Map(),visible=new Map(),pending=new Set()
 let request=null,revision=0,offline=false
 function reset(){
  revision++
  for(const src of cache.values())if(src.startsWith('blob:'))URL.revokeObjectURL(src)
  cache.clear()
  pending.clear()
  for(const song of window.osuLibrary?.songs||[]){
   if(song.cover)pending.add(song.cover)
   for(const bg of song.backgrounds||[])pending.add(bg.url)
  }
 }
 function pump(){
  if(request||socket.readyState!==1)return
  // One job at a time so a jump can immediately reprioritize the queue.
  const url=visible.keys().next().value||pending.values().next().value
  if(!url)return
  pending.delete(url)
  request={url,revision}
  socket.send('thumb:'+url)
 }
 function bind(img,url){
  img.decoding='async'
  if(cache.has(url)||offline)img.src=cache.get(url)||url
  else{
   if(!visible.has(url))visible.set(url,[])
   visible.get(url).push(img)
  }
 }
 socket.onopen=pump
 socket.onmessage=({data})=>{
  const job=request
  request=null
  if(job.revision===revision){
   const src=data.size?URL.createObjectURL(data.slice(0,data.size,'image/jpeg')):job.url
   cache.set(job.url,src)
   for(const img of visible.get(job.url)||[])img.src=src
   visible.delete(job.url)
  }
  pump()
 }
 socket.onclose=()=>{
  offline=true
  for(const [url,images] of visible)for(const img of images)img.src=url
  visible.clear()
 }
 window.addEventListener('pagehide',e=>{if(!e.persisted)socket.close()})
 function begin(force=true){
  if(force)return visible.clear()
  for(const [url,images] of visible){
   const retained=images.filter(img=>img.isConnected)
   if(retained.length)visible.set(url,retained)
   else visible.delete(url)
  }
 }
 return {reset,begin,bind,pump}
})()
