// Load only the selected map's compressed commands. All timing comes from audio.
window.MV=(()=>{
 const stage=$('mvStage'),movie=$('movie'),canvas=$('board')
 const selector=$('mvChoice'),status=$('mvStatus'),pending=new Map()
 const bar=$('playerBar'),screen=$('mvScreen'),full=$('fullMV'),preview=$('seekPreview')
 const curtain=$('mvCurtain')
 let fade,slide,leaving=false
 let idleTimer,clickTimer
 let ambient=false,ambientTimer
 let queue=[],history=[],origin=null,watching=null
 const returnMode=$('mvReturn')
 returnMode.value=prefs.mvReturn==='current'?'current':'original'
 returnMode.onchange=()=>{prefs.mvReturn=returnMode.value}
 function restoreSong(){
  const saved=origin,selected=watching
  origin=watching=null
  if(!saved)return
  if(returnMode.value==='current'||!saved.song){
   variants[current.id]=selected.track.id
   prefs.variants=JSON.stringify(variants)
   prefs.lastSong=current.id
   info()
  }else{
   audio.pause()
   choose(saved.song,false,false,true)
   // Setting the default playback start before loadedmetadata also covers slow files.
   audio.currentTime=saved.time
   updateTime()
   if(saved.playing)start()
  }
  filter(false);center()
 }
 function navigationLabels(watching){
  for(const [id,dir] of [['prev','上'],['next','下']]){
   const label=dir+(watching?'一部 MV':'一首')
   $(id).title=label
   $(id).setAttribute('aria-label',label)
  }
 }
 function step(dir){
  const index=queue.indexOf(current)
  if(queue.length<2){
   audio.currentTime=0
   start()
   return
  }
  if(mode===2){
   if(dir<0&&history.length)return open(history.pop())
   history.push(current)
   dir=1+Math.floor(Math.random()*(queue.length-1))
  }
  open(queue[(index+dir+queue.length)%queue.length])
 }
 function wake(){
  if(stage.hidden||ambient)return
  clearTimeout(idleTimer)
  document.body.classList.remove('mvIdle')
  $('resumeMV').hidden=!audio.paused
  if(!audio.paused)idleTimer=setTimeout(()=>{
   if(!stage.hidden&&!audio.paused&&!$('speedPanel').open)
    document.body.classList.add('mvIdle')
  },2600)
 }
 let mvFullscreen=false
 function fullIcon(){
  const on=!!document.fullscreenElement
  if(!on)mvFullscreen=false
  const app=$('fullPlayer')
  icon(app,on?'shrink':'expand')
  app.title=on?'退出全屏 (F11)':'播放器全屏 (F11)'
  app.setAttribute('aria-label',on?'退出全屏':'播放器全屏')
  icon(full,on?'shrink':'expand')
  full.title=on?'退出全屏 (F)':'全屏 (F)'
  full.setAttribute('aria-label',on?'退出全屏':'全屏')
  wake()
 }
 async function fullscreen(fromMV=true){
  try{
   if(document.fullscreenElement)await document.exitFullscreen()
   else{
    mvFullscreen=fromMV
    await document.documentElement.requestFullscreen()
   }
  }catch{mvFullscreen=false;toast('无法切换全屏')}
 }
 let decoder=null,usingSRBridge=false
 const sr=window.videoSR
 let generation=0,animation,choices=[],draw,videoFailed=false
 window.osuSB=(key,encoded)=>pending.get(key)?.resolve(encoded)
 async function commands(key){
  if(!/^[0-9a-f]{24}$/.test(key))throw Error('Invalid storyboard key')
  if(!pending.has(key)){
   const script=document.createElement('script'),item={}
   item.promise=new Promise((resolve,reject)=>{
    item.resolve=resolve
    script.onerror=()=>reject(Error('Storyboard not found'))
    script.onload=()=>reject(Error('No commands'))
   }).finally(()=>{script.remove();pending.delete(key)})
   pending.set(key,item)
   script.src='.cache/mv/'+key+'.js'
   document.head.append(script)
  }
  const encoded=await pending.get(key).promise
  const binary=atob(encoded),bytes=new Uint8Array(binary.length)
  for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i)
  const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
  return new Response(stream).text()
 }
 function reset(){
  generation++
  cancelAnimationFrame(animation)
  decoder?.close()
  decoder=null
  usingSRBridge=false
  sr?.reset()
  draw=null
  videoFailed=false
  movie.onerror=null
  movie.pause()
  movie.removeAttribute('src')
  movie.load()
  movie.hidden=true
  status.textContent=''
  canvas.getContext('2d').clearRect(0,0,canvas.width,canvas.height)
 }
 function cancelReturn(){
  leaving=false
  document.body.classList.remove('mvLeaving')
  fade?.cancel()
  slide?.cancel()
  fade=slide=null
 }
 function finishClose(){
  reset()
  stage.hidden=true
  queue=[];history=[]
  navigationLabels(false)
  clearTimeout(clickTimer)
  clearTimeout(idleTimer)
  document.body.classList.remove('watchingMV','mvIdle')
  preview.hidden=true
  choices=[]
  restoreSong()
  if(mvFullscreen&&document.fullscreenElement===document.documentElement)document.exitFullscreen().catch(()=>{})
 }
 // Use only the visual renderer. Leave playback, version and song queue alone.
 function stopAmbient(){
  if(!ambient)return
  clearTimeout(ambientTimer)
  ambient=false
  reset()
  stage.hidden=true
  stage.classList.remove('ambient','ambientReady')
  stage.inert=false
 }
 function background(track){
  stopAmbient()
  if(!track?.mv?.length||!stage.hidden)return
  ambient=true
  stage.inert=true
  stage.classList.add('ambient')
  stage.hidden=false
  show({mv:track.mv.find(m=>m.sb)||track.mv[0],track})
 }
 function fadeBackground(){
  if(!ambient)return
  if(window.matchMedia('(prefers-reduced-motion: reduce)').matches)stopAmbient()
  else ambientTimer=setTimeout(stopAmbient,320)
 }
 function close(animate=true){
  if(ambient)return stopAmbient()
  if(stage.hidden)return
  if(!animate||!curtain.animate||window.matchMedia('(prefers-reduced-motion: reduce)').matches){
   cancelReturn()
   finishClose()
   return
  }
  if(leaving)return
  leaving=true
  clearTimeout(clickTimer)
  document.body.classList.add('mvLeaving')
  // Keep rendering until black fully covers both the picture and the shared footer.
  const darken=curtain.animate([{opacity:0},{opacity:1}],{
   duration:170,easing:'ease-in',fill:'forwards'
  })
  fade=darken
  darken.oncancel=()=>{
   if(fade===darken&&leaving)cancelReturn()
  }
  darken.onfinish=()=>{
   if(fade!==darken)return
   try{finishClose()}finally{cancelReturn()}
   fade=curtain.animate([{opacity:1},{opacity:0}],{duration:250,easing:'ease-out'})
   slide=bar.animate([{transform:'translateY(12px)'},{transform:'translateY(0)'}],{
    duration:250,easing:'ease-out'
   })
  }
 }
 function syncVideo(mv,t,compatibility){
  if(usingSRBridge&&$('srMode').value==='off'){
   decoder?.close()
   decoder=null
   usingSRBridge=false
  }
  if(decoder){
   decoder.sync((t-(mv.offset||0))/1000)
   sr?.frame($('compatVideo'),decoder.frameIndex)
   return
  }
  if(!mv.video||videoFailed||movie.readyState<1)return
  if(movie.playbackRate!==audio.playbackRate)movie.playbackRate=audio.playbackRate
  const time=(t-(mv.offset||0))/1000
  const outside=time<0||time>=movie.duration
  if(movie.hidden!==outside){
   movie.hidden=outside
   if(outside)sr?.reset()
  }
  if(outside){if(!movie.paused)movie.pause();return}
  if(!movie.seeking&&Math.abs(movie.currentTime-time)>(audio.paused ? .02 : .1))movie.currentTime=time
  if(audio.paused||audio.seeking||audio.readyState<3){
   if(!movie.paused)movie.pause()
  }else if(movie.paused&&!movie.seeking){
   movie.play().catch(e=>{if(e.name!=='AbortError'&&movie.onerror)movie.onerror()})
  }
  if(sr&&$('srMode').value!=='off'&&movie.readyState>=2&&!movie.seeking){
   const stamp=movie.getVideoPlaybackQuality?.().totalVideoFrames||movie.currentTime
   if(sr.frame(movie,stamp)==='compat')compatibility()
  }
 }
 async function show(choice){
  reset()
  const id=generation,{mv}=choice
  const alive=()=>generation===id
  sr?.show(!!mv.video)
  let compatibility
  if(mv.video){
   movie.muted=true
   movie.defaultPlaybackRate=audio.playbackRate
   function fallback(forSR=false){
    if(!alive()||decoder)return
    usingSRBridge=forSR
    if(!usingSRBridge)movie.onerror=null
    sr?.reset()
    movie.pause()
    movie.hidden=true
    const unavailable=message=>{
     if(!alive())return
     if(usingSRBridge){
      decoder=null
      usingSRBridge=false
      sr?.unavailable()
      return
     }
     sr?.reset()
     videoFailed=true
     status.textContent=message+(mv.sb?'，Storyboard 继续播放':'')
    }
    if(!window.videoBridge){
     unavailable('请通过 osu-player.cmd 启动以启用兼容解码')
     return
    }
    decoder=window.videoBridge.open(mv.video,$('compatVideo'),unavailable)
   }
   compatibility=()=>fallback(true)
   movie.onerror=()=>fallback()
   if(window.videoBridge&&/\.(avi|flv|wmv|mpg|mpeg|mkv)$/i.test(mv.video))fallback()
   else movie.src=mv.video
  }
  let ambientReady=false
  function tick(){
   if(!alive())return
   const t=audio.currentTime*1000
   syncVideo(mv,t,compatibility)
   if(draw)draw(t)
   if(ambient){
    // A seek can drop readyState to HAVE_METADATA. Only wait for the first frame
    // when revealing the video, so resyncing on pause won't replay the fade.
    ambientReady=!!draw||(decoder?!$('compatVideo').hidden:
     !movie.hidden&&!videoFailed&&(ambientReady||movie.readyState>=2))
    stage.classList.toggle('ambientReady',ambientReady)
   }
   animation=requestAnimationFrame(tick)
  }
  tick()
  if(!mv.sb)return
  status.textContent='正在读取 Storyboard…'
  try{
   const sprites=[]
   for(const key of mv.sb){
    const text=await commands(key)
    if(!alive())return
    const list=await Storyboard.parse(text,mv.base,alive)
    if(!alive())return
    for(const s of list)sprites.push(s)
   }
   if(!sprites.length)throw Error('Empty storyboard')
   draw=Storyboard.scene(sprites,canvas,mv.wide)
   if(!videoFailed)status.textContent=''
  }catch(e){
   if(alive())status.textContent='无法读取 Storyboard，请更新曲库并使用新版浏览器'
  }
 }
 function open(song,selected){
  returnToPlaying()
  stopAmbient()
  const candidates=mvTracks(song)
  if(!candidates.length)return
  cancelReturn()
  const entering=stage.hidden
  if(entering){
   origin={song:current,time:audio.currentTime||0,playing:!audio.paused}
   audio.pause()
   // Queue songs, never individual MV versions. Keep the order stable while watching.
   const hasMV=s=>mvTracks(s).length>0
   queue=view.filter(hasMV)
   if(playlist) {
    if(!queue.includes(song))queue=[song]
   }else if(!queue.includes(song)||queue.length<2)queue=songs.filter(hasMV)
   navigationLabels(true)
  }
  clearTimeout(clickTimer)
  const track=selected?.track||(active(song).mv?.length?active(song):candidates[0])
  const switchingVersion=!entering&&current===song&&watching.track===track
  if(!switchingVersion){
   watching={song,track}
   choose(song,false,false,true)
   audio.currentTime=0
   updateTime()
   start()
  }
  choices=candidates.flatMap(v=>v.mv.map(mv=>({track:v,mv})))
  const chosen=selected?.mv||track.mv.find(m=>m.sb)||track.mv[0]
  selector.replaceChildren()
  choices.forEach(({mv},i)=>{
   const opt=document.createElement('option')
   opt.value=i
   opt.textContent=(mv.sb?(mv.video?'Storyboard + 视频':'Storyboard'):'视频')+' · '+mv.label+(choices.length>1?' · '+mv.folder:'')
   selector.append(opt)
   if(mv===chosen)selector.value=i
  })
  $('mvName').textContent=nameOf(song,'Title')+' · '+nameOf(song,'Artist')
  stage.hidden=false
  document.body.classList.add('watchingMV')
  fullIcon()
  if(entering)$('backMV').focus()
  show({mv:chosen,track})
 }
 selector.onchange=()=>open(current,choices[+selector.value])
 $('openMV').onclick=()=>open(current)
 $('backMV').onclick=()=>close()
 $('resumeMV').onclick=start
 screen.onclick=e=>{
  clearTimeout(clickTimer)
  if(e.detail<2)clickTimer=setTimeout(toggle,230)
 }
 screen.ondblclick=()=>{
  clearTimeout(clickTimer)
  fullscreen()
 }
 full.onclick=()=>fullscreen()
 $('fullPlayer').onclick=()=>fullscreen(false)
 document.addEventListener('fullscreenchange',fullIcon)
 for(const area of [stage,bar]){
  area.onpointermove=wake
  area.onpointerdown=wake
  area.onfocusin=wake
 }
 $('speedPanel').onclose=wake
 const seek=$('seek')
 seek.onpointermove=e=>{
  if(stage.hidden||!Number.isFinite(audio.duration))return
  const rect=seek.getBoundingClientRect()
  const ratio=Math.max(0,Math.min(1,(e.clientX-rect.left)/rect.width))
  preview.textContent=clock(ratio*audio.duration)
  preview.style.left=(rect.left+ratio*rect.width)+'px'
  preview.hidden=false
 }
 seek.onpointerleave=seek.onpointercancel=()=>{preview.hidden=true}
 return {open,close,step,wake,version:s=>watching?.song===s?watching?.track:null,fullscreen,background,fadeBackground,visible:()=>!stage.hidden&&!ambient}
})()
