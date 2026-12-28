// Auto shares the song transport, never the standalone MV queue.
window.AutoPlay=(()=>{
 const panel=$('autoPanel'),stage=$('autoStage'),notice=$('autoNotice')
 const source=$('autoSource'),gain=$('hitVolume')
 const {scene,prepare,upper,startTime}=window.AutoRender
 const controls=document.querySelectorAll('body > header,body > main,#playerBar')
 let session=0,frame,ctx,bus,playing=false,entering=false,noticeTimer,skinRevision=0
 let updateStars=null,starTimer
 const mods=window.AutoMods.setup(()=>updateStars?.()),begin=$('autoStart')
 const pending=new Set()
 let resetTiming=null
 function request(action,track={},key,profiles){
  return new Promise((resolve,reject)=>{
   if(!window.videoBridge)return reject(Error('请通过桌面程序或启动脚本打开播放器'))
   const socket=new WebSocket(window.mvDecoder)
   const chunks=[]
   const timeout=setTimeout(()=>socket.close(),action==='choose'?300000:45000)
   socket.onopen=()=>socket.send(action==='stars'?'browse:'+JSON.stringify({query:String(key)}):
     'auto:'+JSON.stringify({action,key,profiles,preview:true,id:track.id,folder:track.folder,source:source.checked?'skin':'map',
       preciseSeek:action==='play'&&trackSource(track)===track.audio,
       skinColours:$('skinColours').checked,ignoreMapSkin:$('ignoreMapSkin').checked,skinCursor:$('skinCursor').checked,
       video:$('autoVideo').checked,storyboard:$('autoStoryboard').checked}))
   socket.onmessage=e=>{
    if(typeof e.data!=='string'){chunks.push(e.data);return}
    const result=JSON.parse(e.data)
    if(result.preciseSeek&&chunks.length)result.wav=new Blob(chunks,{type:'audio/wav'})
    if(result.error)reject(Error(result.error));else resolve(result)
    socket.close()
   }
   socket.onclose=()=>{clearTimeout(timeout);reject(Error('无法读取 Auto 数据，请检查本地服务'))}
  })
 }
 async function skin(action='skin'){
  const revision=++skinRevision
  $('skinLocal').disabled=$('skinReset').disabled=true
  try{
   const result=await request(action)
   if(revision!==skinRevision)return
   $('skinName').textContent=result.name
   const cursor=$('previewCursor')
   cursor.replaceChildren()
   if(result.preview){
    const img=new Image()
    img.onload=()=>{
     if(revision!==skinRevision)return
     img.style.width=img.naturalWidth*window.AutoRender.textureScale(result.preview)+'px'
     cursor.append(img)
    }
    img.src=result.preview
   }
  }catch(e){
   if(revision===skinRevision){
    $('skinName').textContent='皮肤不可用'
    toast(e.message)
   }
  }
  finally{if(revision===skinRevision)$('skinLocal').disabled=$('skinReset').disabled=false}
 }
 $('skinLocal').onclick=()=>skin('choose')
 $('skinReset').onclick=()=>skin('reset')
 const tabs=$('settingsTabs').querySelectorAll('button')
 function preview(){
  const url=current&&coverOf(active(current))
  $('autoPreview').style.backgroundImage=url?'url("'+url+'")':''
  skin()
 }
 for(const tab of tabs)tab.onclick=()=>{
  for(const button of tabs){
   button.setAttribute('aria-pressed',String(button===tab))
   $(button.getAttribute('aria-controls')).hidden=button!==tab
  }
  document.querySelector('#panel .settingsBody').scrollTop=0
  if(!$('autoSettings').hidden)preview()
 }
 $('settings').addEventListener('click',()=>{if(!$('autoSettings').hidden)preview()})
 function visualSetting(id,output,initial,apply){
  const input=$(id)
  input.value=Number.isFinite(+prefs[id])?+prefs[id]:initial
  const update=()=>{
   $(output).textContent=input.value+'%'
   input.style.setProperty('--pct',100*(input.value-input.min)/(input.max-input.min)+'%')
   apply(input.value/100)
  }
  input.oninput=()=>{prefs[id]=input.value;update()}
  update()
 }
 visualSetting('autoDim','dimLevel',80,v=>{
  stage.style.setProperty('--auto-dim',v)
  $('autoPreview').style.setProperty('--auto-dim',v)
 })
 visualSetting('cursorSize','cursorLevel',100,v=>$('previewCursor').style.transform='scale('+v+')')
 for(const id of ['autoStoryboard','autoVideo','ignoreMapSkin','skinCursor']){
  const option=$(id)
  option.checked=prefs[id]==='1'
  option.onchange=()=>{prefs[id]=option.checked?'1':'0'}
 }
 for(const input of [$('mapColours'),$('skinColours')]){
  input.checked=input.value===(prefs.autoColours==='skin'?'skin':'map')
  input.onchange=()=>{if(input.checked)prefs.autoColours=input.value}
 }
 source.checked=prefs.autoSource==='skin'
 source.onchange=()=>{prefs.autoSource=source.checked?'skin':'map'}
 visualSetting('autoMusic','musicLevel',100,()=>{if(playing)applyMasterVolume()})
 function mix(master){
  if(bus)bus.gain.value=playing&&!audio.muted?master*(gain.value/100):0
  return playing?master*($('autoMusic').value/100):master
 }
 function volume(value){
  gain.value=prefs.hitVolume=Math.max(0,Math.min(100,value))
  $('hitLevel').textContent=gain.value+'%'
  gain.style.setProperty('--pct',gain.value+'%')
  if(playing)applyMasterVolume()
 }
 volume(Number(prefs.hitVolume??65))
 gain.oninput=()=>volume(+gain.value)
 function message(text){
  clearTimeout(noticeTimer);notice.textContent=text
  noticeTimer=setTimeout(()=>notice.textContent='',1750)
 }
 function stopSounds(){
  for(const node of pending)node.stop()
  pending.clear()
 }
 function unlock(){
  if(!ctx){
   ctx=new AudioContext({latencyHint:'interactive'})
   bus=ctx.createGain();bus.connect(ctx.destination)
   volume(+gain.value)
  }
  ctx.resume().catch(()=>message('请点击画面启用音效'))
 }
 function clickSound(){
  const buffer=ctx.createBuffer(1,Math.floor(ctx.sampleRate*.044),ctx.sampleRate),samples=buffer.getChannelData(0)
  for(let i=0;i<samples.length;i++){
   const t=i/ctx.sampleRate
   samples[i]=(.52*Math.sin(2*Math.PI*380*t)+.24*(Math.random()-.5))*Math.exp(-118*t)
  }
  return buffer
 }
 function schedule(event,when,buffers,click){
  if(!event.volume||!bus.gain.value)return
  for(const key of event.files){
   const node=ctx.createBufferSource(),level=ctx.createGain()
   node.buffer=buffers.get(key)||click
   level.gain.value=event.volume/100
   node.connect(level);level.connect(bus);pending.add(node)
   node.onended=()=>{pending.delete(node);node.disconnect();level.disconnect()}
   node.start(when)
  }
 }
 const hud=$('autoHud'),skip=$('autoSkip')
 let intro=0,idleTimer,retryTimer,hidden=false
 function setHud(off){
  hidden=off
  hud.inert=off
  hud.classList.toggle('invisible',off)
  stage.classList.toggle('clean',off)
  if(!off)wake()
 }
 function wake(){
  if(!playing||hidden)return
  clearTimeout(idleTimer)
  stage.classList.remove('idle')
  if(!audio.paused)idleTimer=setTimeout(()=>{
   if(!audio.paused)stage.classList.add('idle')
  },2400)
 }
 stage.onpointermove=stage.onpointerdown=wake
 audio.addEventListener('play',wake)
 audio.addEventListener('pause',wake)
 function jump(seconds){
  stopSounds()
  audio.currentTime=seconds
  wake()
 }
 skip.onclick=()=>{jump(intro);unlock();start()}
 function stopRetry(){clearTimeout(retryTimer);retryTimer=null}
 window.addEventListener('keyup',e=>{
  if(['KeyR','Backquote','ControlLeft','ControlRight'].includes(e.code))stopRetry()
 })
 window.addEventListener('blur',stopRetry)
 function shortcut(e){
  if(e.key==='Tab'&&e.shiftKey&&!e.ctrlKey&&!e.altKey){
   if(!e.repeat)setHud(!hidden)
  }else if(e.code==='KeyH'&&!e.ctrlKey&&!e.altKey){
   if(!e.repeat){
    const hide=!$('autoReplay').hidden
    $('autoReplay').hidden=hide
    wake()
   }
  }else if((e.ctrlKey&&e.code==='KeyR')||e.code==='Backquote'){
   if(!e.repeat&&!retryTimer)retryTimer=setTimeout(()=>{
    retryTimer=null
    if(playing){jump(intro);unlock();start()}
   },350)
  }else if(e.code==='Space'){
   if(!e.repeat){
    if(!skip.hidden)skip.onclick()
    else{unlock();toggle()}
   }
  }else return false
  e.preventDefault();return true
 }
 function exit(){
  session++
  if(panel.open)panel.close()
  if(!playing)return
  playing=entering=false;resetTiming=null;stopRetry();clearTimeout(idleTimer)
  stage.classList.remove('entering','rising')
  stage.style.removeProperty('--entry-dim')
  // Release the main controls before media cleanup, even if a decoder fails.
  stage.hidden=true
  for(const el of controls)el.inert=false
  document.body.classList.remove('autoActive')
  applyMasterVolume()
  cancelAnimationFrame(frame);stopSounds();clearTimeout(noticeTimer)
  window.playbackSpeed.setAuto(null)
  window.MV.background(null)
  $('autoCanvas').width=0
  $('openAuto').focus({preventScroll:true})
 }
 async function play(track,map){
  const token=++session
  const selection=mods.value()
  begin.disabled=true
  panel.querySelector('.autoSetup').inert=true
  $('autoInfo').textContent='正在加载谱面和皮肤…'
  try{
   unlock()
   const data=await request('play',track,map.key)
   if(token!==session)return
   const buffers=new Map()
   await Promise.all(Object.entries(data.samples).map(async([key,raw])=>{
    try{
     const bytes=Uint8Array.from(atob(raw),c=>c.charCodeAt(0))
     buffers.set(key,await ctx.decodeAudioData(bytes.buffer))
    }catch{ /* schedule() uses the built-in hit sound. */ }
   }))
   if(token!==session)return
   Object.assign(data,selection)
   data.cursorSize=+$('cursorSize').value/100
   const {events,items}=prepare(data),click=clickSound()
   const draw=scene($('autoCanvas'),data,items)
   const updateStats=window.AutoHud.create(data,events)
   panel.close()
   returnToPlaying()
   audio.pause()
   if(data.wav){
    setTrackSource(track,data.wav)
    delete data.wav
   }
   playing=true
   window.playbackSpeed.setAuto(data.mods)
   applyMasterVolume()
   for(const el of controls)el.inert=true
   document.body.classList.add('autoActive')
   stage.hidden=false
   const firstFrame=startTime(items[0],data.ar)
   const riseDuration=motionAllowed()?560:0
   const bg=data.background
   const hasMV=!!(bg?.video||bg?.sb?.length)
   const entryDim=hasMV?1:Number($('autoDim').value)/100
   entering=riseDuration>0||firstFrame<0
   stage.classList.toggle('entering',entering)
   stage.classList.toggle('rising',riseDuration>0)
   if(entering)stage.style.setProperty('--entry-dim',riseDuration?0:entryDim)
   intro=Math.max(0,(items[0].t-1800)/1000)
   skip.hidden=true
   updateStats(0,0)
   $('autoProgress').style.transform='scaleX(0)'
   $('autoReplay').hidden=false
   setHud(false)
   stage.focus({preventScroll:true})
   audio.currentTime=0
   window.MV.background(hasMV?{mv:[bg]}:null)
   let previous=0,cursor=0,rate=audio.playbackRate
   resetTiming=()=>{
    stopSounds()
    previous=audio.currentTime*1000
    cursor=upper(events,previous-.5)
    rate=audio.playbackRate
   }
   const render=()=>{
    if(!playing||session!==token)return
    const t=audio.currentTime*1000
    if(t<previous||t-previous>220||rate!==audio.playbackRate)resetTiming()
    if(!audio.paused&&!audio.seeking&&audio.readyState>=3){
     while(cursor<events.length&&events[cursor].t<=t+45*rate){
      const event=events[cursor++]
      if(event.t>=t-70)schedule(event,ctx.currentTime+Math.max(0,event.t-t)/(1000*rate),buffers,click)
     }
    }
    previous=t
    draw(t,audio.playbackRate)
    updateStats(upper(events,t),t)
    const duration=Number.isFinite(audio.duration)?audio.duration:0
    const progress=duration?Math.min(1,t/1000/duration):0
    const hideSkip=t/1000>=intro-.5
    if(skip.hidden!==hideSkip)skip.hidden=hideSkip
    $('autoProgress').style.transform='scaleX('+progress+')'
    frame=requestAnimationFrame(render)
   }
   let began,arrived
   function enter(now){
    if(!playing||session!==token)return
    if(riseDuration&&arrived===undefined){
     began??=now
     const k=Math.min(1,(now-began)/riseDuration)
     stage.style.setProperty('--entry-dim',entryDim*k*k*(3-2*k))
     draw(firstFrame+(k-1)*riseDuration,1,k)
     if(k<1){frame=requestAnimationFrame(enter);return}
     stage.classList.remove('rising')
    }
    // Start this clock on arrival, never on panel close or during the rise.
    arrived??=now
    const t=firstFrame+(now-arrived)*rate
    if(t<0){
     draw(t,rate)
     frame=requestAnimationFrame(enter)
     return
    }
    entering=false
    stage.classList.remove('entering')
    stage.style.removeProperty('--entry-dim')
    message('Auto  ·  '+$('modSummary').textContent+'  ·  Shift + Tab 隐藏界面　Esc 返回')
    start()
    frame=requestAnimationFrame(render)
   }
   if(entering)frame=requestAnimationFrame(enter)
   else enter(performance.now())
  }catch(e){
   if(token!==session)return
   if(panel.open)$('autoInfo').textContent=e.message
   else{exit();toast(e.message)}
  }finally{
   if(token===session){
    panel.querySelector('.autoSetup').inert=false
    begin.disabled=false
   }
  }
 }
 const starCache=new Map()
 async function ratings(id){
  const entry=starCache.get(id)
  if(entry&&Date.now()-entry.time<3600000)return entry.rows
  const result=await request('stars',{},id)
  const rows=result.items?.find(item=>item.id===id)?.difficulties
  if(!rows?.length)throw Error('未找到官网难度')
  starCache.set(id,{time:Date.now(),rows})
  return rows
 }
 function starOf(map,rows){
  const matches=rows.filter(d=>d.mode==='osu'&&(map.beatmapId?d.id===map.beatmapId:d.version===map.name))
  const rating=matches.length===1?matches[0].difficulty_rating:null
  return Number.isFinite(rating)&&rating>=0?rating:null
 }
 async function populate(maps,track,token){
  const box=$('autoMaps'),info=$('autoInfo')
  const title=nameOf(current,'Title')+' · '+maps.length+' 个难度'
  const fallback=Number(track.setId||track.folder?.match(/^([1-9]\d{0,9})(?:\s|$)/)?.[1])
  const groups=new Map()
  maps.sort((a,b)=>(a.stars??Infinity)-(b.stars??Infinity)||a.count-b.count)
  let selected
  function select(button,map){
   if(selected===button)return
   selected?.setAttribute('aria-pressed','false')
   selected=button
   button.setAttribute('aria-pressed','true')
   mods.select(map)
   begin.disabled=false
   begin.onclick=()=>play(track,map)
  }
  const rows=maps.map(map=>{
   const id=map.setId||fallback
   const button=document.createElement('button'),rating=document.createElement('span')
   const local=Number.isFinite(map.stars)
   rating.className='rating'
   button.append(map.name,rating)
   button.setAttribute('aria-pressed','false')
   button.onclick=()=>select(button,map)
   button.ondblclick=()=>{if(!begin.disabled)begin.click()}
   box.append(button)
   const item={map,button,rating,base:map.stars??null,pending:!!id&&!local}
   if(!local&&Number.isInteger(id)&&id>0){
    if(!groups.has(id))groups.set(id,[])
    groups.get(id).push(item)
   }
   return item
  })
  if(!rows.length){info.textContent='此音频没有可演示的谱面';return}
  const live=()=>token===session&&panel.open
  let revision=0,modified=false
  function show(stars=null){
   const focus=document.activeElement
   let missing=false
   for(const row of rows){
    const {map,rating}=row
    const value=stars?stars[map.key]:row.base
    const valid=Number.isFinite(value)
    row.stars=valid?value:null
    if(!valid)missing=true
    rating.classList.toggle('unknown',!valid)
    rating.textContent=valid?'★ '+value.toFixed(2):stars?'无法计算':row.pending?'查询中…':'暂无星级'
    rating.title=stars?'Mod 星级 · 本地计算'+(row.base==null?'':' · 原始 ★ '+row.base.toFixed(2)):map.starSource||''
   }
   info.textContent=title+(stars&&missing?' · 部分星级无法计算，请检查 rosu-pp-py':' · 星级从低到高')
   rows.sort((a,b)=>(a.stars??Infinity)-(b.stars??Infinity)||a.map.count-b.map.count)
   if(rows.some((r,i)=>box.children[i]!==r.button)){
    box.replaceChildren(...rows.map(row=>row.button))
    if(box.contains(focus))focus.focus({preventScroll:true})
    if(selected.offsetTop<box.scrollTop||selected.offsetTop+selected.offsetHeight>box.scrollTop+box.clientHeight)
     box.scrollTop=selected.offsetTop-(box.clientHeight-selected.offsetHeight)/2
   }
  }
  updateStars=()=>{
   if(!live())return
   clearTimeout(starTimer)
   const id=++revision,profiles=mods.profiles(maps)
   modified=!!profiles
   $('autoRatingLabel').textContent=modified?'Mod 星级':'原始星级'
   if(!modified){show();return}
   info.textContent=title+' · 正在计算 Mod 星级…'
   for(const row of rows)row.rating.textContent='…'
   starTimer=setTimeout(async()=>{
    if(!live()||id!==revision)return
    let stars={}
    try{stars=(await request('modStars',track,null,profiles)).stars||{}}catch{}
    if(live()&&id===revision)show(stars)
   },120)
  }
  select(rows[0].button,rows[0].map)
  // Official fallback supplies only unmodified stars. Never replace a mod result.
  for(const [id,items] of groups){
   let remote=[]
   try{remote=await ratings(id)}catch{}
   if(!live())return
   for(const row of items){
    row.pending=false
    row.base=starOf(row.map,remote)
    if(row.base!==null)row.map.starSource='osu! 官网'
   }
   if(!modified)show()
  }
 }
 async function open(){
  if(!current||!active(current).hasStandard||playing||window.MV.visible()||document.body.classList.contains('immersive'))return
  const track=active(current),token=++session
  panel.querySelector('.autoSetup').inert=false
  begin.disabled=true
  begin.onclick=null
  updateStars=null
  $('autoRatingLabel').textContent='原始星级'
  mods.select(null)
  $('autoMaps').replaceChildren()
  $('autoInfo').textContent='正在查找当前音频的谱面…'
  panel.showModal()
  try{
   const {maps}=await request('list',track)
   if(token!==session||!panel.open)return
   await populate(maps,track,token)
  }catch(e){if(token===session)$('autoInfo').textContent=e.message}
 }
 panel.onclose=()=>{
  if(panel.open)return
  clearTimeout(starTimer)
  updateStars=null
  if(!playing)session++
 }
 $('openAuto').onclick=open
 $('autoCanvas').onclick=()=>{if(!entering){unlock();toggle()}}
 function key(e){
  if(panel.open)return false
  if(!playing){
   if(e.code!=='KeyA'||!current||!active(current).hasStandard||e.ctrlKey||e.metaKey||e.altKey||e.repeat||e.isComposing||
      /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)||document.querySelector('dialog[open]')||
      document.body.classList.contains('immersive')||window.MV.visible())return false
   e.preventDefault();open();return true
  }
  if(e.key==='F11')return false
  if(entering&&e.key!=='Escape'){e.preventDefault();return true}
  if(shortcut(e))return true
  if(e.altKey&&['ArrowUp','ArrowDown'].includes(e.key)){
   volume(+gain.value+(e.key==='ArrowUp'?5:-5));message('击打音效  '+gain.value+'%')
  }else if(e.key==='Escape')exit()
  else if(e.ctrlKey)return false
  else if(!e.altKey&&!e.metaKey&&['ArrowLeft','ArrowRight'].includes(e.key)){
   const end=Number.isFinite(audio.duration)?audio.duration:Infinity
   jump(Math.min(end,Math.max(0,audio.currentTime+(e.key==='ArrowRight'?5:-5))))
  }
  else if(e.key==='Enter'||e.key==='Tab')return false
  e.preventDefault();return true
 }
 for(const event of ['pause','seeking','seeked','waiting','ratechange'])
  audio.addEventListener(event,()=>resetTiming?.())
 audio.addEventListener('volumechange',()=>{if(playing)mix(Number($('vol').value)/100)})
 return {key,exit,mix,sync:()=>{if(playing||panel.open)exit()}}
})()
