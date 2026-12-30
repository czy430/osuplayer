const $=id=>document.getElementById(id), audio=$('audio'), prefs=localStorage
const paths={
 listAdd:'M3 5H19M3 11H12M3 17H10M18 12V22M13 17H23',
 immerse:'M3 8V4H8 M16 4H21V8 M21 16V20H16 M8 20H3V16 M8 12L11 9L16 14L18 12',
 back:'M15 4L7 12L15 20',
 expand:'M3 9V3H9 M15 3H21V9 M21 15V21H15 M9 21H3V15',
 shrink:'M9 3V9H3 M21 9H15V3 M15 21V15H21 M3 15H9V21',
 play:'M6 4L20 12L6 20Z',pause:'M6 4H10V20H6Z M14 4H18V20H14Z',
 next:'M5 5L16 12L5 19Z M19 5V19',prev:'M19 5L8 12L19 19Z M5 5V19',
 heart:'M12 21L3 12C-3 4 7 -1 12 6C17 -1 27 4 21 12Z',
 volume:'M3 9H7L12 5V19L7 15H3Z M16 8Q20 12 16 16 M19 5Q26 12 19 19',
 muted:'M3 9H7L12 5V19L7 15H3Z M16 9L22 15 M22 9L16 15',
 search:'M18 10A8 8 0 1 1 2 10A8 8 0 1 1 18 10M16 16L22 22',
 repeat:'M3 11V9Q3 5 7 5H21L17 1M21 13V15Q21 19 17 19H3L7 23',
 one:'M3 11V9Q3 5 7 5H21L17 1M21 13V15Q21 19 17 19H3L7 23M10 11L12 9V15',
 shuffle:'M2 6H5C11 6 13 18 18 18H22L19 15M2 18H5Q8 18 10 15M14 9Q16 6 18 6H22L19 3',
 target:'M20 12A8 8 0 1 1 4 12A8 8 0 1 1 20 12M12 1V7M12 17V23M1 12H7M17 12H23',
 gear:'M9 3L10 1H14L15 4L18 5L21 5L23 9L20 12L23 15L21 19L18 19L15 20L14 23H10L9 20L6 19L3 19L1 15L4 12L1 9L3 5L6 5Z M16 12A4 4 0 1 1 8 12A4 4 0 1 1 16 12',
 close:'M5 5L19 19M5 19L19 5',bars:'M4 10V16M9 5V20M14 8V18M19 11V15'
}
function icon(el,name,label=''){
 el.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+paths[name]+'"/></svg>'
 if(label)el.append(label)
}
document.querySelectorAll('[data-icon]').forEach(el=>icon(el,el.dataset.icon,el.textContent))
let songs=[],view=[],current,favoritesOnly=false,mode=Number(prefs.mode||0),historyStack=[]
const mvTracks=s=>[s,...s.alternates||[]].filter(v=>v.mv?.length)
let onlyMV=false,playlist=null
let displayRows=[],blocks=[]
const expanded=new Set()
const variants=JSON.parse(prefs.variants||'{}')
const active=s=>window.MV?.version?.(s)||s.alternates?.find(v=>v.id===variants[s.id])||s
const backgrounds=JSON.parse(prefs.backgrounds||'{}')
const coverOf=track=>track.backgrounds?.find(b=>b.url===backgrounds[track.id])?.url||track.cover
const bpmText=s=>s.bpm?s.bpm.main+' BPM':'BPM —'
const difficulty=s=>s.versions?.join(' / ')||s.Title
const fav=new Set(JSON.parse(prefs.favorites||'[]')), height=84
const motionAllowed=()=>!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
const slideTiming={duration:340,easing:'cubic-bezier(.22,.72,.22,1)'}
let edge=0,listSlide=null,outgoingRows=null
let candidate=null,returnTimer=null,returnTop=0,listTop=0,listHeld=false
const pickHistory=[]
$('language').checked=prefs.language!=='0'
$('sort').value=prefs.sort||''
function nameOf(song,k){
 const s=active(song)
 return ($('language').checked&&s[k+'Unicode'])||s[k]||s[k+'Unicode']||'—'
}
let timer
function toast(msg,ms=3000){
 clearTimeout(timer);$('toast').textContent=msg;$('toast').hidden=false
 timer=setTimeout(()=>$('toast').hidden=true,ms)
}
const romanOrder=new Intl.Collator('en',{numeric:true,sensitivity:'base'})
const roman=(s,key)=>active(s)[key]?.trim()||active(s)[key+'Unicode']||'—'
function filter(reset=true){
 cancelBrowse()
 const words=$('query').value.trim().toLowerCase().split(/\s+/)
 const grouped=new Map()
 blocks=[]
 for(const s of playlist?window.Playlists.tracks(playlist):songs){
  if((onlyMV&&!mvTracks(s).length)||(favoritesOnly&&!fav.has(s.id))||!words.every(w=>s.text.includes(w)))continue
  if(playlist||!s.group)blocks.push([s])
  else{
   if(!grouped.has(s.group)){
    grouped.set(s.group,[])
    blocks.push(grouped.get(s.group))
   }
   grouped.get(s.group).push(s)
  }
 }
 const key=$('sort').value
 const collator=new Intl.Collator('zh',{numeric:true})
 const byLength=key==='shortest'||key==='longest'
 const compare=(a,b)=>{
  if(byLength){
   const x=active(a).duration,y=active(b).duration
   if(!x||!y)return Number(!x)-Number(!y)
   return key==='shortest'?x-y:y-x
  }
  if(key==='bpm')return (active(a).bpm?.main??Infinity)-(active(b).bpm?.main??Infinity)
  if(key==='romanTitle'||key==='romanArtist'){
   const field=key==='romanTitle'?'Title':'Artist'
   const other=field==='Title'?'Artist':'Title'
   return romanOrder.compare(roman(a,field),roman(b,field))||
          romanOrder.compare(roman(a,other),roman(b,other))
  }
  return collator.compare(nameOf(a,key),nameOf(b,key))
 }
 for(const group of grouped.values()){
  group.sort(byLength||key==='bpm'?compare:(a,b)=>collator.compare(difficulty(a),difficulty(b)))
 }
 if(key)blocks.sort((a,b)=>compare(a[0],b[0]))
 view=blocks.flat()
 $('count').textContent=view.length.toLocaleString()+' 首歌曲'
 if(reset&&words[0])for(const id of grouped.keys())expanded.add(id)
 rebuild()
 if(view.includes(current))center()
 else{
  stopListSlide()
  if(reset)$('list').scrollTop=0
  listTop=$('list').scrollTop
  render(true)
 }
}
function sizeList(){
 const box=$('list')
 edge=(candidate||view.includes(current))?Math.max(0,(box.clientHeight-height)/2):0
 $('space').style.height=displayRows.length*height+2*edge+'px'
}
function rebuild(){
 displayRows=[]
 for(const group of blocks){
  const first=group[0]
  if(first.group&&!playlist){
   displayRows.push({header:group})
   if(!expanded.has(first.group))continue
  }
  displayRows.push(...group)
 }
 sizeList()
}
function toggleGroup(id){
 window.uiMotion.transition(()=>{
  if(expanded.has(id))expanded.delete(id)
  else expanded.add(id)
  stopListSlide()
  rebuild()
  if(current?.group===id)center(false,0,false)
  else render(true)
 })
 if(candidate||returnTimer!==null)scheduleReturn()
}
let last=-1,mountedList
const renderedRows=new Map()
function render(force=false,resized=false){
 const box=$('list'),start=Math.max(0,Math.floor((box.scrollTop-edge)/height)-4)
 if(!force&&!resized&&last===start)return
 const end=Math.min(displayRows.length,start+Math.ceil(box.clientHeight/height)+10)
 const upward=start<last
 last=start
 mountedList=displayRows
 // Keep the animated layer small even when the scroll spacer is 500,000px tall.
 const rows=$('songRows')
 rows.style.top=(edge+start*height)+'px'
 rows.style.height=Math.max(0,end-start)*height+'px'
 // A scroll only changes the edges of the virtual window. Leave overlapping
 // buttons and their decoded images mounted until the list itself changes.
 if(force)renderedRows.clear()
 else for(const [index,row] of renderedRows){
  if(index<start||index>=end){
   row.remove()
   renderedRows.delete(index)
  }
 }
 window.listImages?.begin(force)
 const frag=document.createDocumentFragment()
 if(!view.length&&force)frag.append(playlist&&!$('query').value.trim()?'暂无可播放歌曲，点击「编辑歌单」添加':favoritesOnly?'没有匹配的收藏':'没有匹配的歌曲')
 for(let i=start;i<end;i++){
  const entry=displayRows[i],group=entry.header
  const s=group?group[0]:entry,track=active(s)
  const top=((i-start)*height+(s.group&&!group?6:4))+'px'
  const selected=group?group.includes(current)&&!expanded.has(s.group):s===current
  const existing=renderedRows.get(i)
  if(existing){
   existing.style.top=top
   existing.classList.toggle('selected',selected)
   existing.classList.toggle('candidate',s===candidate&&!group)
   existing.updateBadge?.(selected)
   continue
  }
  const row=document.createElement('button')
  row.className='row'+(selected?' selected':'')
  if(s===candidate&&!group)row.className+=' candidate'
  row.style.top=top
  row.innerHTML='<span class="blank"></span><div><b></b><small></small></div><span></span>'
  const cover=coverOf(track)
  if(cover){
   const img=new Image()
   img.draggable=false
   img.alt='';img.onerror=()=>img.replaceWith(Object.assign(document.createElement('span'),{className:'blank'}))
   if(window.listImages)window.listImages.bind(img,cover)
   else img.src=cover
   row.firstChild.replaceWith(img)
  }
  const title=row.querySelector('b'),subtitle=row.querySelector('small')
  if(group){
   const open=expanded.has(s.group)
   row.className+=' pack'
   title.textContent=nameOf(s,'Title')
   subtitle.textContent='歌曲集 · '+group.length+' 首　'+nameOf(s,'Artist')
   if(['shortest','longest'].includes($('sort').value)&&track.duration){
    subtitle.textContent='歌曲集 · '+group.length+' 首 · '+($('sort').value==='shortest'?'最短 ':'最长 ')+clock(track.duration)+'　'+nameOf(s,'Artist')
   }
   row.lastChild.textContent=open?'−':'+'
   row.setAttribute('aria-expanded',String(open))
   row.title=s.group
   row.onclick=()=>toggleGroup(s.group)
  }else{
   if(s.group)row.className+=' child'
   title.textContent=s.group?difficulty(s):nameOf(s,'Title')
   subtitle.textContent=s.group?nameOf(s,'Title')+' · '+nameOf(s,'Artist'):nameOf(s,'Artist')
   row.title=title.textContent+' · '+subtitle.textContent
   const badge=document.createElement('em')
   badge.textContent=bpmText(track)+'\n'+(track.duration?clock(track.duration):'—')
   const slot=row.lastChild
   let previous
   row.updateBadge=active=>{
    const symbol=active?'bars':fav.has(s.id)?'heart':''
    if(previous===symbol)return
    previous=symbol
    if(symbol)icon(slot,symbol)
    else slot.innerHTML=''
    slot.append(badge)
   }
   row.updateBadge(selected)
   row.onclick=e=>{
    if(onlyMV||e?.detail===0||e?.detail===2&&inspecting===s)return selectSong(s,true)
    if(e?.detail>2)return
    if(!candidate)returnTop=$('list').scrollTop
    candidate=s
    inspectSong(s)
    render(false,true)
    scheduleReturn()
   }
   row.oncontextmenu=e=>{
    e.preventDefault()
    window.Playlists.open(s)
   }
  }
  if(group?group.some(item=>mvTracks(item).length):mvTracks(s).length)row.className+=' hasMV'
  renderedRows.set(i,row)
  frag.append(row)
 }
 if(force)rows.replaceChildren(frag)
 else if(upward)rows.prepend(frag)
 else rows.append(frag)
 window.listImages?.pump()
}
function selectSong(song,confirm=false){
 if(onlyMV&&window.MV)return window.MV.open(song)
 if(song!==current)return choose(song,true)
 cancelBrowse()
 center(true)
 if(confirm)start()
 else toggle()
}
let inspecting=null
function inspectSong(song){
 inspecting=song
 $('immerse').hidden=true
 $('trackDetails').scrollTop=0
 showBackground(active(song))
 info()
}
$('trackDetails').onpointermove=$('trackDetails').onwheel=()=>{if(inspecting)scheduleReturn()}
function cancelBrowse(){
 if(inspecting){
  inspecting=null
  $('immerse').hidden=false
  if(current){showBackground(active(current));info()}
 }
 if(returnTimer!==null)clearTimeout(returnTimer)
 returnTimer=null
 candidate=null
}
function returnToPlaying(){
 if(!candidate&&returnTimer===null)return
 cancelBrowse()
 center(true,0,true,current,returnTop)
}
function scheduleReturn(){
 if(returnTimer!==null)clearTimeout(returnTimer)
 returnTimer=null
 if(!listHeld&&(candidate||view.includes(current)))returnTimer=setTimeout(returnToPlaying,5000)
}
function suggestSong(previous=false){
 if(!view.length)return
 let pick
 if(previous){
  // Keep the latest pick available after the preview times out.
  const visible=new Map(view.map(s=>[s.id,s]))
  const index=pickHistory.findLastIndex(id=>visible.has(id)&&visible.get(id)!==(candidate||current))
  if(index<0)return
  pick=visible.get(pickHistory[index])
  pickHistory.length=index+1
 }else{
  const choices=view.filter(s=>s!==current&&s!==candidate)
  pick=choices.length?choices[Math.floor(Math.random()*choices.length)]:
   view.find(s=>s!==current)||current
  if(pickHistory.at(-1)!==pick.id)pickHistory.push(pick.id)
  if(pickHistory.length>100)pickHistory.shift()
 }
 previewSong(pick)
}
function moveSelection(direction){
 if(!view.length)return
 const index=view.indexOf(candidate||current)
 const next=index<0?(direction>0?0:view.length-1):(index+direction+view.length)%view.length
 previewSong(view[next],direction)
}
function previewSong(pick,direction=0){
 if(!candidate)returnTop=$('list').scrollTop
 candidate=pick
 if(inspecting)inspectSong(pick)
 center(true,direction,true,candidate)
 scheduleReturn()
}
function browseList(){
 stopListSlide()
 scheduleReturn()
}
$('list').onscroll=()=>{
 // Programmatic jumps also dispatch scroll, after the new rows have rendered.
 if($('list').scrollTop!==listTop){
  listTop=$('list').scrollTop
  browseList()
 }
 render()
}
$('list').onpointerdown=()=>{
 listHeld=true
 scheduleReturn()
}
function releaseList(){
 if(!listHeld)return
 listHeld=false
 scheduleReturn()
}
for(const event of ['pointerup','pointercancel','lostpointercapture','dragend','blur'])
 window.addEventListener?.(event,releaseList,true)
// Recover when the mouse button was released outside the WebView.
window.addEventListener?.('pointermove',e=>{if(listHeld&&!e.buttons)releaseList()},true)
function stopListSlide(){
 listSlide?.cancel()
 listSlide=null
 outgoingRows?.remove()
 outgoingRows=null
}
$('list').onwheel=$('list').ontouchmove=browseList
function resizeList(){
 // Preserve the user's scroll anchor and keep already decoded thumbnails mounted.
 sizeList()
 const box=$('list')
 // The half-viewport padding on both ends keeps the centered offset constant.
 if(edge)box.scrollTop=listTop
 listTop=box.scrollTop
 render(false,true)
}
if(window.ResizeObserver)new ResizeObserver(()=>requestAnimationFrame(resizeList)).observe($('list'))
else window.onresize=resizeList
function center(animate=false,direction=0,expand=true,target=current,fallbackTop=null){
 const box=$('list'),rows=$('songRows')
 const oldTop=box.scrollTop,previous=oldTop-edge
 const transform=listSlide?getComputedStyle(rows).transform:'none'
 const carry=transform==='none'?0:new DOMMatrixReadOnly(transform).m42
 stopListSlide()
 if(!playlist&&expand&&target?.group&&view.includes(target)&&!expanded.has(target.group)){
  expanded.add(target.group);rebuild()
 }else sizeList()
 let i=displayRows.indexOf(target)
 if(i<0&&target?.group)i=displayRows.findIndex(r=>r.header?.includes(target))
 if(i>=0)box.scrollTop=Math.max(0,edge+(i+.5)*height-box.clientHeight/2)
 else if(fallbackTop!==null)box.scrollTop=fallbackTop
 listTop=box.scrollTop
 let distance=listTop-edge-previous+carry
 const moving=(i>=0||fallbackTop!==null)&&animate&&rows.animate&&motionAllowed()&&Math.abs(distance)>=1
 // Distant jumps replace the entire virtual window. Keep the old rows onscreen
 // while the new window slides in, without scrolling through thousands of rows.
 const far=moving&&Math.abs(distance)>Math.max(3*height,box.clientHeight/2)
 if(direction&&distance*direction<0)distance=direction*height
 const timing={duration:far?620:440,easing:'cubic-bezier(.22,.65,.25,1)'}
 if(far){
  distance=Math.sign(distance)*Math.min(Math.abs(distance),height*1.6)
  const old=outgoingRows=document.createElement('div')
  old.className='outgoingRows'
  old.inert=true
  old.style.top=(parseFloat(rows.style.top)+carry-oldTop)+'px'
  old.style.width=box.clientWidth+'px'
  old.append(...rows.children)
  $('listFrame').append(old)
  old.animate([{transform:'translateY(0)',opacity:1},{transform:'translateY('+(-distance)+'px)',opacity:0}],{...timing,fill:'forwards'})
 }
 // Keep the clicked button mounted during normal selection. Replacing the
 // pointer target also drops focus and can cancel a second click mid-slide.
 const reuse=animate&&!far&&mountedList===displayRows
 render(!reuse,reuse)
 if(!moving)return
 // Only the outgoing copy fades away. The live rows stay visible throughout.
 const anim=rows.animate([{transform:'translateY('+distance+'px)'},{transform:'translateY(0)'}],timing)
 listSlide=anim
 anim.onfinish=()=>{if(listSlide===anim)stopListSlide()}
}
let shownCover,coverRequest=0,slides=[]
function clearSlides(){
 for(const animation of slides)animation.cancel()
 slides=[]
 for(const id of ['oldWall','oldCover']){
  $(id).hidden=true
  $(id).style.backgroundImage='none'
 }
}
function changeArtwork(url,direction){
 const request=++coverRequest
 const wall=$('wall'),cover=$('cover')
 const slide=direction&&shownCover!==undefined&&url!==shownCover&&wall.animate&&motionAllowed()
 function commit(){
  if(request!==coverRequest)return
  clearSlides()
  const old=wall.style.backgroundImage
  shownCover=url
  cover.hidden=!url
  cover.onerror=()=>{cover.hidden=true}
  wall.style.backgroundImage=url?'url("'+url+'")':'none'
  if(url)cover.src=url
  if(!slide)return
  for(const layer of [$('oldCover'),$('oldWall')]){
   layer.style.backgroundImage=old
   layer.hidden=false
   slides.push(layer.animate([{transform:'translateX(0)'},{transform:'translateX('+(-100*direction)+'%)'}],{...slideTiming,fill:'forwards'}))
  }
  for(const layer of [cover,wall]){
   slides.push(layer.animate([{transform:'translateX('+(100*direction)+'%)'},{transform:'translateX(0)'}],slideTiming))
  }
  const last=slides.at(-1)
  last.onfinish=()=>{if(slides.includes(last))clearSlides()}
 }
 // Keep the previous picture on screen while the new file is being decoded.
 if(slide&&url){
  const image=new Image()
  image.src=url
  if(image.decode){image.decode().then(commit,commit);return}
 }
 commit()
}
function showBackground(track,direction=0){
 const url=coverOf(track)
 changeArtwork(url,direction)
 const picker=$('backgroundChoice'),choices=track.backgrounds||[]
 $('backgroundPicker').hidden=choices.length<2
 picker.replaceChildren()
 for(const [i,bg] of choices.entries()){
  const option=document.createElement('option')
  option.value=bg.url
  option.textContent='背景 '+(i+1)+'/'+choices.length+' · '+bg.versions.join(' / ')
  picker.append(option)
  if(bg.url===url)picker.title=option.textContent
 }
 picker.value=url
}
function switchBackground(step){
 const track=active(inspecting||current),choices=track.backgrounds
 if(inspecting)scheduleReturn()
 if(!choices?.length)return
 const i=choices.findIndex(bg=>bg.url===coverOf(track))
 backgrounds[track.id]=step?choices[(i+step+choices.length)%choices.length].url:$('backgroundChoice').value
 prefs.backgrounds=JSON.stringify(backgrounds)
 showBackground(track,step||Math.sign(choices.findIndex(bg=>bg.url===backgrounds[track.id])-i))
 updateMediaArtwork(track)
 render(true)
}
$('previousBackground').onclick=()=>switchBackground(-1)
$('nextBackground').onclick=()=>switchBackground(1)
$('backgroundChoice').onchange=()=>switchBackground(0)
function updateMediaArtwork(track){
 if(inspecting)return
 const cover=coverOf(track)
 if('mediaSession' in navigator)navigator.mediaSession.metadata=new MediaMetadata({title:$('title').textContent,artist:$('artist').textContent,artwork:cover?[{src:cover}]:[]})
}
function info(){
 if(!current)return
 const s=inspecting||current
 $('title').textContent=nameOf(s,'Title')
 $('artist').textContent=nameOf(s,'Artist')
 if(!inspecting)document.title=$('title').textContent+' · osu!player'
 const track=active(s),tempo=track.bpm
 $('openMV').hidden=!!inspecting||!track.mv?.length
 $('openAuto').hidden=!!inspecting||!track.hasStandard
 $('format').textContent=track.format
 $('tempo').textContent=bpmText(track)+(tempo&&tempo.low!==tempo.high?'  ('+tempo.low+'–'+tempo.high+')':'')
 window.playbackSpeed?.refresh()
 $('difficulty').textContent=s.group||s.alternates?.length?difficulty(track):''
 const variant=$('variant')
 variant.hidden=!!inspecting||!s.alternates?.length
 variant.replaceChildren()
 if(!variant.hidden){
  const versions=[s,...s.alternates]
  for(const [index,v] of versions.entries()){
   const option=document.createElement('option')
   option.value=v.id
   option.textContent='版本 '+(index+1)+'/'+versions.length+' · '+(v.lazer?'osu!lazer':v.folder)+' · '+(v.mv?'MV · ':'')+(v.duration?clock(v.duration)+' · ':'')+bpmText(v)+' · '+v.format
   option.title=difficulty(v)
   variant.append(option)
  }
  variant.value=track.id
 }
 $('source').textContent=track.Source?'来源　'+track.Source:''
 $('heart').classList.toggle('on',fav.has(s.id))
 $('heart').title=fav.has(s.id)?'取消收藏':'收藏'
 updateMediaArtwork(track)
}
$('variant').onchange=e=>{
 const playing=!audio.paused
 variants[current.id]=e.target.value
 prefs.variants=JSON.stringify(variants)
 choose(current,playing)
 filter(false);center()
}
// Auto may have a sample-addressable copy of the current local MP3. Keep it
// for seamless return to the player and release it on the next source change.
let preciseTrack=null
function trackSource(track){
 return preciseTrack&&preciseTrack.original===track.audio?preciseTrack.url:track.audio
}
function setTrackSource(track,wav){
 if(preciseTrack&&(wav||preciseTrack.original!==track.audio)){
  URL.revokeObjectURL(preciseTrack.url)
  preciseTrack=null
 }
 if(wav)preciseTrack={original:track.audio,url:URL.createObjectURL(wav)}
 audio.src=trackSource(track)
}
function choose(s,autoplay,follow=true,stayInMV=false,direction=0){
 if(!s)return
 cancelBrowse()
 const changed=current&&current!==s&&!stayInMV
 const motion=changed?(direction||Math.sign(view.indexOf(s)-view.indexOf(current))||1):0
 if(!stayInMV)window.MV?.close(false)
 if(current!==s)$('trackDetails').scrollTop=0
 current=s
 if(!stayInMV)prefs.lastSong=s.id
 const track=active(s)
 showBackground(track,motion)
 info();setTrackSource(track)
 if(motion)window.uiMotion.track(motion)
 window.playbackSpeed?.apply()
 updateTime()
 if(autoplay)start()
 if(!stayInMV){window.Immersion?.sync(track);window.AutoPlay?.sync(track)}
 if(follow)center(!!motion,direction);else render(true)
}
function start(){
 audio.play().catch(e=>{if(e.name!=='AbortError')toast('音频无法播放，请检查文件或重新扫描')})
}
function toggle(){
 if(inspecting&&inspecting!==current)return selectSong(inspecting,true)
 if(inspecting)cancelBrowse()
 if(!current)return
 if(audio.paused)start();else audio.pause()
}
function step(dir){
 if(window.MV?.visible())return window.MV.step(dir)
 const queue=view.length?view:playlist?window.Playlists.tracks(playlist):songs
 if(!queue.length)return
 let i=queue.indexOf(current)
 if(mode===2&&queue.length>1){
  while(dir<0&&historyStack.length){
   const prior=historyStack.pop()
   if(queue.includes(prior))return choose(prior,true,true,false,dir)
  }
  if(i>=0)historyStack.push(current)
  i=i<0?Math.floor(Math.random()*queue.length):(i+1+Math.floor(Math.random()*(queue.length-1)))%queue.length
 }else i=i<0?(dir>0?0:queue.length-1):(i+dir+queue.length)%queue.length
 choose(queue[i],true,true,false,dir)
}
function updateMode(){
 const label=['列表循环','单曲循环','随机播放'][mode]
 icon($('mode'),['repeat','one','shuffle'][mode],label)
 $('mode').title=label
 audio.loop=mode===1
}
$('mode').onclick=()=>{prefs.mode=mode=(mode+1)%3;updateMode();window.uiMotion.pop($('mode').firstChild)}
updateMode()
$('play').onclick=toggle
$('next').onclick=()=>step(1)
$('prev').onclick=()=>step(-1)
audio.onended=()=>step(1)
audio.onplay=audio.onpause=()=>{
 icon($('play'),audio.paused?'play':'pause')
 $('play').title=audio.paused?'播放':'暂停'
 window.MV?.wake()
}
audio.onerror=()=>toast('无法读取音频，请切换歌曲或重新扫描曲库')
const clock=t=>Math.floor(t/60)+':'+String(Math.floor(t%60)).padStart(2,'0')
function updateTime(){
 const d=Number.isFinite(audio.duration)?audio.duration:0,t=audio.currentTime||0
 $('elapsed').textContent=clock(t);$('duration').textContent=clock(d)
 $('seek').value=d?1000*t/d:0
 $('seek').style.setProperty('--pct',$('seek').value/10+'%')
}
audio.ontimeupdate=audio.ondurationchange=updateTime
$('seek').oninput=()=>{if(audio.duration)audio.currentTime=audio.duration*$('seek').value/1000;updateTime()}
function applyMasterVolume(){
 const master=Number($('vol').value)/100
 audio.volume=window.AutoPlay?.mix?.(master)??master
}
function volume(v){
 prefs.volume=$('vol').value=v
 applyMasterVolume()
 $('level').textContent=v+'%'
 $('vol').style.setProperty('--pct',v+'%')
 icon($('mute'),v?'volume':'muted')
}
volume(Number(prefs.volume??45))
$('vol').oninput=e=>volume(+e.target.value)
$('mute').onclick=()=>{if(+$('vol').value){prefs.previous=$('vol').value;volume(0)}else volume(Number(prefs.previous||45))}
$('query').oninput=()=>window.uiMotion.transition(filter)
$('sort').onchange=e=>{
 if(!playlist)prefs.sort=e.target.value
 window.uiMotion.transition(filter)
}
$('language').onchange=e=>{prefs.language=e.target.checked?'1':'0';info();filter(false);center()}
$('heart').onclick=()=>{
 if(!current)return
 const id=(inspecting||current).id
 if(fav.has(id))fav.delete(id);else fav.add(id)
 prefs.favorites=JSON.stringify([...fav]);info()
 window.uiMotion.pop($('heart').firstChild)
 if(favoritesOnly)window.uiMotion.transition(()=>filter(false))
 else filter(false)
}
function playLocalMap(record){
 const owner=songs.find(s=>s.id===record.id||s.aliases?.includes(record.id))
 if(!owner){toast('未找到对应音频，请更新曲库');return}
 variants[owner.id]=record.id
 prefs.variants=JSON.stringify(variants)
 tab(false)
 if(current===owner&&audio.src===trackSource(record)){
  info();center(true);start()
 }else choose(owner,true)
}
function tab(liked,mv=false,list=null){
 const from=$(playlist?'playlists':onlyMV?'mvOnly':favoritesOnly?'liked':'all')
 const to=$(list?'playlists':mv?'mvOnly':liked?'liked':'all')
 if(playlist!==list){
  historyStack=[]
  $('sort').value=list?'':prefs.sort||''
 }
 playlist=list
 window.Playlists?.updateBar()
 onlyMV=mv
 $('mvOnly').classList.toggle('active',mv)
 favoritesOnly=liked;$('liked').classList.toggle('active',liked);$('all').classList.toggle('active',!liked&&!mv&&!list)
 $('query').value=''
 window.uiMotion.tabChange(filter,from,to)
}
$('mvOnly').onclick=()=>tab(false,true)
$('all').onclick=()=>tab(false)
$('liked').onclick=()=>tab(true)
$('locate').onclick=()=>{cancelBrowse();if(!view.includes(current))tab(false);center(true)}
$('settings').onclick=()=>$('panel').showModal()
$('close').onclick=()=>$('panel').close()
window.onkeydown=e=>{
 if(e.key==='F11'&&!e.ctrlKey&&!e.altKey&&!e.metaKey&&!e.shiftKey){
  e.preventDefault()
  if(!e.repeat)window.MV.fullscreen(false)
  return
 }
 if(window.AutoPlay?.key(e))return
 if($('speedPanel').open){
  if(e.code==='Space'&&e.target.tagName!=='BUTTON'){toggle();e.preventDefault()}
  return
 }
 if($('autoPanel').open||$('panel').open||$('cataloguePanel')?.open||$('playlistPanel').open||e.altKey||e.metaKey||e.isComposing)return
 if(e.target===$('query')){
  if(e.key==='Escape'){
   e.preventDefault() // Keep the search text and filtered queue.
   e.target.blur()
  }
  return
 }
 const vertical=!e.shiftKey&&(e.key==='ArrowUp'||e.key==='ArrowDown')
 if(e.ctrlKey){
  if(e.target.tagName==='SELECT')return
  if(vertical){
   e.preventDefault()
   const next=Number($('vol').value)+(e.key==='ArrowUp'?5:-5)
   volume(Math.max(0,Math.min(100,next)))
  }else if(!e.shiftKey&&(e.key==='ArrowLeft'||e.key==='ArrowRight')){
   e.preventDefault()
   if(!e.repeat)step(e.key==='ArrowRight'?1:-1)
  }
  return
 }
 if(window.Immersion?.handleKey(e))return
 if(window.MV?.visible()){
  if(e.key==='Escape'&&!document.fullscreenElement){window.MV.close();e.preventDefault();return}
  window.MV.wake()
  if(e.code==='KeyF'&&!e.repeat){window.MV.fullscreen();e.preventDefault();return}
  if(e.key==='Escape'&&document.fullscreenElement)return
 }
 if(e.target.tagName==='SELECT')return
 if(!window.MV?.visible()){
  if(vertical){
   e.preventDefault()
   moveSelection(e.key==='ArrowUp'?-1:1)
   return
  }
  if(e.key==='F2'){
   e.preventDefault()
   if(!e.repeat)suggestSong(e.shiftKey)
   return
  }
  if(candidate&&(e.code==='Space'||e.key==='Enter')){
   e.preventDefault()
   selectSong(candidate,true)
   return
  }
 }
 if(e.code==='Space')toggle()
 else if(e.key==='/'&&!window.MV?.visible())$('query').focus()
 else if(e.key==='ArrowRight'||e.key==='ArrowLeft')audio.currentTime=Math.max(0,audio.currentTime+(e.key==='ArrowRight'?5:-5))
 else return
 e.preventDefault()
}
if('mediaSession' in navigator){
 navigator.mediaSession.setActionHandler('nexttrack',()=>step(1))
 navigator.mediaSession.setActionHandler('previoustrack',()=>step(-1))
}
function load(){
 window.listImages?.reset()
 const data=window.osuLibrary
 if(!data?.songs){$('title').textContent='请通过 osu-player.cmd 启动并建立曲库';return}
 if(window.MV?.visible())window.MV.close(false)
 window.AutoPlay?.exit()
 const playingId=current&&active(current).id
 const roots=new Map()
 const copies=new Map()
 songs=[]
 for(const record of data.songs){
  let root=roots.get(record.versionOf)
  if(root){
   if(record.copyOf)copies.set(record.id,record.copyOf)
   else (root.alternates??=[]).push(record)
   ;(root.aliases??=[]).push(record.id)
  }else{
   root={...record}
   roots.set(root.id,root)
   songs.push(root)
  }
  for(const id of record.formerCopies||[]){
   ;(root.aliases??=[]).push(id)
   copies.set(id,record.copyOf||record.id)
  }
 }
 for(const s of songs){
  if(copies.has(variants[s.id]))variants[s.id]=copies.get(variants[s.id])
  s.text=[s,...s.alternates||[]].map(v=>[v.Title,v.TitleUnicode,v.Artist,v.ArtistUnicode,v.Tags,v.Source,v.folder,v.lazer?'osu!lazer':'',...(v.versions||[]),bpmText(v)].join(' ')).join(' ').toLowerCase()
  for(const id of s.aliases||[]){
   if(fav.delete(id))fav.add(s.id)
   if(prefs.lastSong===id){
    prefs.lastSong=s.id
    const selected=copies.get(id)||id
    if(s.alternates?.some(v=>v.id===selected))variants[s.id]=selected
   }
  }
 }
 // A new map can become the first record of an existing version group.
 if(playingId){
  const owner=songs.find(s=>s.id===playingId||s.aliases?.includes(playingId))
  if(owner){
   prefs.lastSong=owner.id
   variants[owner.id]=copies.get(playingId)||playingId
  }
 }
 prefs.favorites=JSON.stringify([...fav])
 prefs.variants=JSON.stringify(variants)
 $('stats').textContent=data.maps+' 个谱面 · '+songs.length+' 首歌曲 · '+data.songs.filter(s=>!s.copyOf).length+' 个音频版本 · 跳过 '+data.errors+' 个无效谱面'
 const old=current
 current=songs.find(s=>s.id===prefs.lastSong)||songs[0]
 window.Playlists?.sync()
 historyStack=[];filter()
 if(!current){window.Immersion?.exit();audio.pause();$('title').textContent='未找到歌曲';return}
 if(old&&audio.src===trackSource(active(current)))info()
 else choose(current,false)
 center()
}
load()
