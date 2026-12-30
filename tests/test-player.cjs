const assert=require('node:assert/strict')
const fs=require('node:fs')
const vm=require('node:vm')
const {fileURLToPath}=require('node:url')
const items={}
function element(){
 return {style:{setProperty(){}},classList:{toggle(){}},append(){},replaceChildren(){},replaceWith(){},querySelector(){return {}},setAttribute(key,value){this[key]=value},lastChild:{append(){}},firstChild:{replaceWith(){}},clientHeight:500,scrollTop:0,value:'',pause(){},play(){return Promise.resolve()}}
}
const windowEvents={}
const context=vm.createContext({window:{addEventListener(type,fn){windowEvents[type]=fn}},navigator:{},localStorage:{},document:{
 getElementById(id){return items[id]??=element()},createElement:element,createDocumentFragment:element,querySelectorAll(){return []}
},Image:class{},Intl,console})
const run=s=>vm.runInContext(s,context)
for(const f of ['.cache/library.js','web/player.js','web/motion.js'])run(fs.readFileSync(f,'utf8'))
const songs=run('songs')
assert.ok(songs.length>0)
assert.equal(songs.length,new Set(songs.map(s=>s.id)).size)
for(const song of songs){
 assert.ok(fs.existsSync(fileURLToPath(song.audio)))
 if(song.cover)assert.ok(fs.existsSync(fileURLToPath(song.cover)))
}
const first=songs[0]
assert.equal(items.audio.src,first.audio)
assert.equal(items.language.checked,true)
assert.equal(items.title.textContent,first.TitleUnicode||first.Title)
items.language.checked=false
items.language.onchange({target:items.language})
assert.equal(context.localStorage.language,'0')
assert.equal(items.title.textContent,first.Title)
assert.equal(items.artist.textContent,first.Artist)
items.query.value=first.TitleUnicode||first.Title
items.query.oninput()
assert.ok(run('view.includes(current)'))
assert.equal(items.tags,undefined)
assert.ok(!fs.readFileSync('index.html','utf8').includes('id="tags"'))
const tagged=songs.find(s=>!s.alternates&&s.Tags.split(/\s+/).some(t=>t.length>4&&!s.text.replace(s.Tags.toLowerCase(),'').includes(t.toLowerCase())))
const tag=tagged.Tags.split(/\s+/).find(t=>t.length>4&&!tagged.text.replace(tagged.Tags.toLowerCase(),'').includes(t.toLowerCase()))
items.query.value=tag
items.query.oninput()
assert.ok(run('view').includes(tagged))
console.log('Tags remain searchable without a visible tag list.')
items.all.onclick()
items.next.onclick()
assert.equal(items.audio.src,songs[1].audio)
// The first and last rows need as much scrolling room as middle rows.
const movements=[],pendingCovers=[]
items.songRows.children=[]
items.songRows.prepend=()=>{}
context.document.createElement=()=>Object.assign(element(),{remove(){this.removed=true},animate(frames,options){this.animation={frames,options}}})
for(const id of ['songRows','cover','oldCover','wall','oldWall']){
 items[id].animate=(frames,options)=>{
  const anim={id,frames,options,cancel(){this.cancelled=true}}
  movements.push(anim)
  return anim
 }
}
context.getComputedStyle=()=>({transform:'none'})
context.window.matchMedia=()=>({matches:false})
context.Image=class {decode(){return {then(fn){pendingCovers.push(fn)}}}}
function checkCenter(){
 const i=run('displayRows.indexOf(current)')
 assert.ok(i>=0)
 assert.equal(run('edge')+84*i+42-items.list.scrollTop,items.list.clientHeight/2)
 assert.ok(items.list.scrollTop<=parseFloat(items.space.style.height)-items.list.clientHeight)
}
items.prev.onclick()
checkCenter()
assert.equal(items.list.scrollTop,0)
assert.equal(movements.at(-1).frames[0].transform,'translateY(-84px)')
pendingCovers.shift()()
assert.equal(movements.at(-1).frames[0].transform,'translateX(-100%)')
items.prev.onclick()
checkCenter()
assert.equal(items.list.scrollTop,parseFloat(items.space.style.height)-items.list.clientHeight)
items.next.onclick()
checkCenter()
assert.equal(movements.at(-1).frames[0].transform,'translateY(84px)')
items.next.onclick()
checkCenter()
pendingCovers.pop()()
assert.equal(movements.at(-1).frames[0].transform,'translateX(100%)')
assert.equal(items.oldCover.hidden,false)
for(const commit of pendingCovers.splice(0))commit()
assert.equal(items.cover.src,songs[1].cover)
movements.at(-1).onfinish()
assert.equal(items.oldCover.hidden,true)
assert.equal(items.oldWall.hidden,true)
const mounted=run('renderedRows.get(displayRows.indexOf(current))')
items.list.clientHeight=620
context.window.onresize()
checkCenter()
assert.equal(run('renderedRows.get(displayRows.indexOf(current))'),mounted)
context.window.matchMedia=()=>({matches:true})
const previousCount=movements.length
run('choose(songs[5],false)')
checkCenter()
assert.equal(movements.length,previousCount)
run('choose(songs[1],false)')
console.log('Centered edge rows, direction, interrupted slides, stale images, resize and reduced motion passed.')
items.heart.onclick()
items.liked.onclick()
assert.equal(run('view.length'),1)
run('choose(songs.find(s=>!s.cover),false)')
if(songs.some(s=>!s.cover))assert.equal(items.cover.hidden,true)
console.log(songs.length,'tracks verified. Language, search, track selection, favorites and cover fallback passed.')

items.all.onclick()
const packs=Object.groupBy(songs.filter(s=>s.group),s=>s.group)
assert.ok(Object.keys(packs).length)
assert.equal(run('displayRows.filter(r=>r.header).length'),Object.keys(packs).length)
const pack=Object.values(packs)[0]
context.pack=pack
run('expanded.clear();rebuild();toggleGroup(pack[0].group)')
assert.equal(run('displayRows.filter(r=>r.group===pack[0].group).length'),pack.length)
run('choose(pack[0],false,true)')
checkCenter()
assert.equal(items.difficulty.textContent,pack[0].versions.join(' / '))
assert.ok(items.tempo.textContent.includes(pack[0].bpm.main+' BPM'))
run('toggleGroup(pack[0].group)')
assert.ok(!run('displayRows.includes(current)'))
items.locate.onclick()
assert.ok(run('displayRows.includes(current)'))
items.query.value=pack[0].versions[0]
items.query.oninput()
assert.ok(run('displayRows.includes(current)'))
items.all.onclick()
const multi=songs.find(s=>s.alternates)
context.multi=multi
const priorPlay=items.audio.play
let localStarts=0
items.audio.play=()=>{localStarts++;return Promise.resolve()}
run("tab(false,true);$('query').value='excluded';playLocalMap(multi.alternates[0])")
assert.equal(items.audio.src,multi.alternates[0].audio)
assert.ok(run("!onlyMV&&!favoritesOnly&&view.includes(current)&&$('query').value===''"))
run('playLocalMap(multi)')
assert.equal(items.audio.src,multi.audio)
assert.equal(localStarts,2)
items.audio.play=priorPlay
run('choose(multi,false)')
assert.equal(items.variant.hidden,false)
const previousFlags=[multi.hasStandard,multi.alternates[0].hasStandard]
multi.hasStandard=true
multi.alternates[0].hasStandard=false
items.variant.onchange({target:{value:multi.id}})
assert.equal(items.openAuto.hidden,false)
items.variant.onchange({target:{value:multi.alternates[0].id}})
assert.equal(items.openAuto.hidden,true)
;[multi.hasStandard,multi.alternates[0].hasStandard]=previousFlags
assert.equal(items.audio.src,multi.alternates[0].audio)
run('fav.clear();fav.add(multi.alternates[0].id);prefs.lastSong=multi.alternates[0].id;load()')
assert.ok(run('fav.has(multi.id)&&current.id===multi.id&&fav.size===1'))
assert.equal(items.audio.src,multi.alternates[0].audio)
const records=context.window.osuLibrary.songs
assert.equal(new Set(records.map(v=>v.id)).size,records.length)
const playable=new Set(songs.flatMap(s=>[s.id,...(s.alternates||[]).map(v=>v.id)]))
assert.equal(playable.size,records.filter(v=>!v.copyOf).length)
for(const v of records){
 assert.equal(playable.has(v.id),!v.copyOf)
 if(v.copyOf)assert.ok(playable.has(v.copyOf))
}
const examples=records.filter(v=>!v.copyOf&&v.Title==='Echoes of Memoria')
if(examples.length>1){
 assert.equal(run("songs.filter(s=>s.Title==='Echoes of Memoria').length"),1)
 run("choose(songs.find(s=>s.Title==='Echoes of Memoria'),false)")
 for(const v of examples){
  items.variant.onchange({target:{value:v.id}})
  assert.equal(items.audio.src,v.audio)
  assert.equal(items.variant.value,v.id)
  assert.equal(items.difficulty.textContent,v.versions.join(' / '))
  assert.equal(items.openMV.hidden,!v.mv?.length)
  assert.equal(items.source.textContent,v.Source?'来源　'+v.Source:'')
  assert.equal(items.cover.hidden,!v.cover)
  if(v.cover)assert.equal(items.cover.src,v.cover)
 }
 run('load()')
 assert.equal(items.variant.value,examples.at(-1).id)
 console.log(examples.length,'independent Echoes of Memoria versions passed.')
}
for(const record of records.filter(r=>r.backgrounds)){
 assert.equal(new Set(record.backgrounds.map(b=>b.url)).size,record.backgrounds.length)
 for(const b of record.backgrounds)assert.ok(b.versions.length&&fs.existsSync(fileURLToPath(b.url)))
}
const bake=records.find(r=>r.folder.startsWith('2263958 '))
if(bake){
 context.bake=bake
 run('choose(songs.find(s=>s.id===(bake.versionOf||bake.id)),false)')
 items.variant.onchange({target:{value:bake.id}})
 assert.equal(items.backgroundPicker.hidden,false)
 assert.equal(bake.backgrounds.length,4)
 assert.equal(bake.backgrounds.flatMap(b=>b.versions).length,7)
 items.audio.currentTime=42
 for(const bg of bake.backgrounds){
  assert.equal(items.cover.src,bg.url)
  assert.ok(items.wall.style.backgroundImage.includes(bg.url))
  assert.equal(items.audio.currentTime,42)
  assert.equal(items.audio.src,bake.audio)
  items.nextBackground.onclick()
 }
 assert.equal(items.cover.src,bake.cover)
 items.previousBackground.onclick()
 assert.equal(items.cover.src,bake.backgrounds[3].url)
 items.backgroundChoice.value=bake.backgrounds[2].url
 items.backgroundChoice.onchange()
 assert.equal(items.cover.src,bake.backgrounds[2].url)
 items.variant.onchange({target:{value:run('current.alternates[0].id')}})
 assert.equal(items.backgroundPicker.hidden,run('!active(current).backgrounds'))
 assert.equal(items.cover.src,run('active(current).cover'))
 items.variant.onchange({target:{value:bake.id}})
 assert.equal(items.cover.src,bake.backgrounds[2].url)
 assert.equal(JSON.parse(context.localStorage.backgrounds)[bake.id],items.cover.src)
 console.log('BAKENOHANA: 4 backgrounds, wraparound, direct selection, playback position and version preferences passed.')
}
const keys=new Set()
for(const s of songs){
 assert.ok(s.bpm.low<=s.bpm.main&&s.bpm.main<=s.bpm.high)
 for(const v of s.alternates||[])assert.ok(fs.existsSync(fileURLToPath(v.audio)))
 if(s.group)continue
 const key=[s.Artist,s.Title].map(t=>t.normalize('NFKC').toLowerCase().trim()).join('|')
 assert.ok(!keys.has(key),key)
 keys.add(key)
}
console.log('BPM, grouping, search, deduplication, variants and favorite migration passed.')
function sortBy(key){
 items.sort.value=key
 items.sort.onchange({target:items.sort})
 assert.equal(context.localStorage.sort,key)
}
function ordered(values,compare){
 for(let i=1;i<values.length;i++)assert.ok(compare(values[i-1],values[i])<=0,'Out of order at '+i)
}
items.all.onclick()
for(const [key,field] of [['romanTitle','Title'],['romanArtist','Artist']]){
 sortBy(key)
 const collator=new Intl.Collator('en',{numeric:true,sensitivity:'base'})
 const firsts=run('blocks.map(group=>active(group[0]))')
 ordered(firsts,(a,b)=>collator.compare(a[field]||a[field+'Unicode']||'—',b[field]||b[field+'Unicode']||'—'))
 const ids=run('view.map(s=>s.id)')
 items.language.checked=true
 items.language.onchange({target:items.language})
 assert.deepEqual(run('view.map(s=>s.id)'),ids)
 items.language.checked=false
 items.language.onchange({target:items.language})
}
for(const key of ['shortest','longest']){
 sortBy(key)
 const compare=key==='shortest'?(a,b)=>a-b:(a,b)=>b-a
 const groups=run('blocks.map(group=>group.map(s=>active(s).duration))')
 ordered(groups.map(group=>group[0]).filter(Boolean),compare)
 for(const group of groups)ordered(group.filter(Boolean),compare)
 assert.ok(groups.some(group=>group.length>1))
}
const events={},classes=new Set(),timeouts=new Map()
context.setTimeout=(cb,delay)=>{timeouts.set(delay,()=>cb());return delay}
context.clearTimeout=delay=>timeouts.delete(delay)
context.document.body={classList:{add:name=>classes.add(name),remove:(...names)=>names.forEach(name=>classes.delete(name))}}
context.document.addEventListener=(type,fn)=>events[type]=fn
context.document.documentElement={requestFullscreen:async()=>{
 context.document.fullscreenElement=context.document.documentElement
 events.fullscreenchange()
}}
context.document.exitFullscreen=async()=>{
 context.document.fullscreenElement=null
 events.fullscreenchange()
}
context.cancelAnimationFrame=()=>{}
context.requestAnimationFrame=cb=>{context.frame=cb;return 1}
Object.assign(items.audio,{currentTime:15,paused:false,readyState:4})
for(const id of ['mvStage','board','movie','backMV']){
 const el=context.document.getElementById(id)
 Object.assign(el,{hidden:true,load(){},focus(){},removeAttribute(){},getContext:()=>({clearRect(){}})})
}
let forceCompat=false,closedSR=false
context.window.videoSR={reset(){},show(){},frame(s){if(forceCompat&&s===items.movie)return 'compat'}}
run(fs.readFileSync('web/mv.js','utf8'))
run(fs.readFileSync('web/speed.js','utf8'))
const speedCases=[['dt',1.5,true],['nc',1.5,false],['ht',.75,true],['dc',.75,false]]
for(const [id,rate,keep] of speedCases){
 const at=items.audio.currentTime
 items[id].onclick()
 assert.equal(items.audio.currentTime,at)
 assert.equal(items.audio.playbackRate,rate)
 assert.equal(items.audio.defaultPlaybackRate,rate)
 assert.equal(items.audio.preservesPitch,keep)
 assert.equal(items.movie.playbackRate,rate)
 assert.equal(items[id]['aria-pressed'],'true')
 assert.equal(parseFloat(items.pitchText.textContent),keep?0:Number((12*Math.log2(rate)).toFixed(2)))
 assert.ok(items.tempo.textContent.includes(run("String(Number((active(current).bpm.main*audio.playbackRate).toFixed(2)))+' BPM'")))
 assert.ok(items.speedSummary.textContent.endsWith(run('clock(active(current).duration/audio.playbackRate)')))
}
items.speedControl.value=134
items.speedControl.oninput()
assert.equal(items.audio.playbackRate,1.34)
items.keepPitch.onclick()
assert.equal(items.audio.preservesPitch,true)
items.pitchControl.value=7
items.pitchControl.oninput()
assert.equal(items.audio.playbackRate,2**(7/12))
assert.equal(items.audio.preservesPitch,false)
items.nc.onclick()
items.next.onclick()
items.audio.onloadedmetadata()
assert.equal(items.audio.playbackRate,1.5)
assert.equal(items.audio.preservesPitch,false)
items.mode.onclick()
assert.equal(items.audio.loop,true)
assert.equal(items.audio.playbackRate,1.5)
items.mode.onclick();items.mode.onclick()
run(fs.readFileSync('web/speed.js','utf8'))
assert.equal(items.audio.playbackRate,1.5)
assert.equal(items.audio.preservesPitch,false)
console.log('DT, NC, HT, DC, custom rates, pitch, BPM, loop and preferences passed.')
run(fs.readFileSync('web/auto-mods.js','utf8'))
for(const [rate,follow] of [[1,false],[.68,true],[1.35,false]]){
 context.window.playbackSpeed.setAuto({rate,follow})
 items.audio.onloadedmetadata()
 assert.equal(items.audio.playbackRate,rate)
 assert.equal(items.audio.preservesPitch,!follow)
 assert.equal(run('prefs.playbackRate'),'1.5')
 assert.equal(run('prefs.pitchMode'),'follow')
 context.window.playbackSpeed.setAuto(null)
 assert.equal(items.audio.defaultPlaybackRate,1.5)
 assert.equal(items.audio.playbackRate,1.5)
 assert.equal(items.audio.preservesPitch,false)
}
items.mvOnly.onclick()
assert.ok(run('view.length>0&&view.every(s=>mvTracks(s).length)'))
const clip=run('view.find(s=>s.mv?.length>1&&s.mv.every(m=>m.video&&!m.sb))')
assert.ok(clip)
context.clip=clip
run('choose(clip,false)')
assert.equal(items.openMV.hidden,false)
items.openMV.onclick()
assert.equal(items.mvStage.hidden,false)
assert.ok(classes.has('watchingMV'))
assert.equal(items.fullMV['aria-label'],'全屏')
const expandIcon=items.fullMV.innerHTML
items.fullMV.onclick()
assert.equal(items.fullMV['aria-label'],'退出全屏')
assert.notEqual(items.fullMV.innerHTML,expandIcon)
items.mvScreen.ondblclick()
assert.equal(items.fullMV.innerHTML,expandIcon)
context.window.onkeydown({target:{},code:'KeyF',preventDefault(){}})
assert.equal(items.fullMV['aria-label'],'退出全屏')
timeouts.get(2600)()
assert.ok(classes.has('mvIdle'))
items.mvStage.onpointermove()
assert.ok(!classes.has('mvIdle'))
items.audio.paused=true
items.audio.onpause()
assert.equal(items.resumeMV.hidden,false)
assert.equal(timeouts.has(2600),false)
items.audio.paused=false
items.audio.onplay()
assert.equal(items.resumeMV.hidden,true)
items.audio.duration=100
items.seek.getBoundingClientRect=()=>({left:10,width:200})
items.seek.onpointermove({clientX:110})
assert.equal(items.seekPreview.textContent,'0:50')
items.seek.onpointerleave()
assert.equal(items.seekPreview.hidden,true)
assert.equal(items.movie.src,clip.mv[0].video)
items.movie.readyState=4
items.movie.duration=1000
items.movie.currentTime=0
items.movie.paused=true
items.audio.currentTime=10+clip.mv[0].offset/1000
items.movie.playbackRate=1
context.frame()
assert.equal(items.movie.playbackRate,1.5)
items.normalSpeed.onclick()
assert.equal(items.movie.playbackRate,1)
assert.equal(items.audio.playbackRate,1)
assert.equal(items.audio.preservesPitch,true)
assert.ok(Math.abs(items.movie.currentTime-10)<0.01)
context.window.videoBridge={open:()=>({sync(){},close(){closedSR=true}})}
items.srMode.value='2x'
forceCompat=true
context.frame()
assert.equal(items.movie.hidden,true)
context.frame()
items.srMode.value='off'
forceCompat=false
context.frame()
assert.equal(closedSR,true)
assert.equal(items.movie.hidden,false)
delete context.window.videoBridge
items.mvChoice.value=1
items.mvChoice.onchange()
assert.equal(items.movie.src,clip.mv[1].video)
items.backMV.onclick()
assert.equal(items.mvStage.hidden,true)
assert.equal(classes.has('watchingMV'),false)
assert.equal(context.document.fullscreenElement,null)
console.log('MV overlay, idle, pause, timeline preview and fullscreen controls passed.')
items.all.onclick()
console.log('MV filtering, playback entry, offset, selection and exit passed.')
const second=run('songs.find(s=>s!==clip&&s.mv?.length&&s.mv.every(m=>m.video&&!m.sb))')
const noVideo=run('songs.find(s=>!mvTracks(s).length)')
Object.assign(context,{second,noVideo})
const roots=[element(),element(),element()]
context.document.querySelectorAll=()=>roots
const ambientClasses=new Set()
items.mvStage.classList={
 add:s=>ambientClasses.add(s),
 remove:(...values)=>values.forEach(v=>ambientClasses.delete(v)),
 toggle:(s,on)=>on?ambientClasses.add(s):ambientClasses.delete(s)
}
run(fs.readFileSync('web/immersion.js','utf8'))
items.immerse.focus=items.exitImmersion.focus=()=>{}
const key=(code,value,target=items.exitImmersion)=>context.window.onkeydown({code,key:value,target,preventDefault(){}})
function arrow(value,ctrlKey=false,target=items.exitImmersion,repeat=false){
 let prevented=false
 context.window.onkeydown({key:value,ctrlKey,target,repeat,preventDefault(){prevented=true}})
 return prevented
}
items.fullPlayer.onclick()
assert.equal(items.fullPlayer['aria-label'],'退出全屏')
const fullTime=items.audio.currentTime
items.openMV.onclick()
items.backMV.onclick()
assert.equal(context.document.fullscreenElement,context.document.documentElement)
assert.equal(items.audio.currentTime,fullTime)
key('F11','F11')
assert.equal(context.document.fullscreenElement,null)
key('F11','F11',items.query)
assert.equal(context.document.fullscreenElement,context.document.documentElement)
items.fullPlayer.onclick()
assert.equal(context.document.fullscreenElement,null)
run('volume(98)')
assert.ok(arrow('ArrowUp',true))
assert.equal(items.audio.volume,1)
assert.ok(arrow('ArrowDown',true))
assert.equal(items.level.textContent,'95%')
assert.equal(context.localStorage.volume,95)
run('volume(3)')
arrow('ArrowDown',true)
assert.equal(items.audio.volume,0)
assert.equal(arrow('ArrowUp',false,{tagName:'SELECT'}),false)
assert.equal(arrow('ArrowDown',true,{tagName:'SELECT'}),false)
assert.equal(arrow('ArrowDown',false,items.query),false)
assert.equal(arrow('ArrowUp',true,items.query),false)
assert.equal(arrow('ArrowRight',true,items.query),false)
let focused=null
items.query.focus=()=>{focused=items.query}
items.query.blur=()=>{focused=null}
key('Slash','/')
assert.equal(focused,items.query)
items.query.value=tag
items.query.oninput()
const filtered=run('view')
context.window.onkeydown({key:'Escape',target:focused,isComposing:true})
assert.equal(focused,items.query)
let preventedClear=false
context.window.onkeydown({key:'Escape',target:focused,preventDefault(){preventedClear=true}})
assert.ok(preventedClear)
assert.equal(focused,null)
assert.equal(items.query.value,tag)
assert.equal(run('view'),filtered)
assert.ok(arrow('ArrowUp',false,focused||{}))
items.all.onclick()
run('volume(45)')
key('KeyI','i',items.query)
assert.ok(!classes.has('immersive'))
items.immerse.onclick()
assert.ok(classes.has('immersive')&&roots.every(el=>el.inert))
assert.equal(items.mvStage.hidden,true)
items.exitImmersion.onclick()
assert.ok(!classes.has('immersive')&&roots.every(el=>!el.inert))
items.immerseMV.checked=true
items.immerseMV.onchange()
assert.equal(context.localStorage.immerseMV,'1')
run('view=[clip,noVideo,second];choose(clip,false)')
items.audio.paused=true
items.audio.currentTime=10+clip.mv[0].offset/1000
const beforeImmersion=[items.audio.src,items.audio.currentTime]
items.movie.readyState=1
key('KeyI','i')
assert.ok(!ambientClasses.has('ambientReady'))
items.movie.readyState=4
context.frame()
assert.equal(context.window.MV.visible(),false)
assert.ok(ambientClasses.has('ambientReady'))
assert.equal(items.audio.paused,true)
assert.deepEqual([items.audio.src,items.audio.currentTime],beforeImmersion)
// Seeking and tighter pause-time sync can both temporarily drop to HAVE_METADATA.
for(const [direction,target] of [['ArrowRight',15],['ArrowLeft',10]]){
 items.audio.paused=false
 assert.ok(arrow(direction))
 context.frame()
 assert.ok(Math.abs(items.movie.currentTime-target)<.01)
 for(const paused of [false,true]){
  items.audio.paused=paused
  if(paused){
   items.movie.currentTime+=.05
   context.frame()
   assert.ok(Math.abs(items.movie.currentTime-target)<.01)
  }
  items.movie.seeking=true
  items.movie.readyState=1
  context.frame()
  assert.ok(ambientClasses.has('ambientReady'),'keep MV visible while seeking')
  items.movie.seeking=false
  items.movie.readyState=4
  context.frame()
 }
}
items.movie.duration=9
context.frame()
assert.ok(!ambientClasses.has('ambientReady'))
items.movie.duration=1000
context.frame()
assert.ok(ambientClasses.has('ambientReady'))
key('Escape','Escape')
assert.ok(items.mvStage.hidden&&items.exitImmersion.hidden)
assert.equal(items.audio.paused,true)
context.window.matchMedia=()=>({matches:false})
items.immerse.onclick()
items.exitImmersion.onclick()
assert.ok(timeouts.has(320))
items.immerse.onclick()
assert.ok(!timeouts.has(320))
run('mode=0')
assert.ok(arrow('ArrowRight',true))
arrow('ArrowRight',true,items.exitImmersion,true)
arrow('ArrowUp')
assert.equal(run('candidate'),null)
assert.equal(items.audio.volume,.45)
arrow('ArrowUp',true)
assert.equal(items.audio.volume,.5)
assert.ok(run('current===noVideo')&&items.mvStage.hidden&&classes.has('immersive'))
run('step(1)')
assert.ok(run('current===second')&&!items.mvStage.hidden&&classes.has('immersive'))
key('KeyI','i')
timeouts.get(320)()
assert.ok(items.mvStage.hidden&&!classes.has('immersive'))
context.window.matchMedia=()=>({matches:true})
items.audio.paused=false
console.log('Immersion, paused MV, return, rapid re-entry and normal song queue passed.')
run('view=[clip,noVideo,second];window.MV.open(clip)')
items.fullMV.onclick()
assert.equal(items.next.title,'下一部 MV')
assert.equal(items.prev.title,'上一部 MV')
assert.ok(arrow('ArrowLeft',true))
assert.ok(run('current===second&&window.MV.visible()'))
arrow('ArrowRight',true)
assert.ok(run('current===clip&&window.MV.visible()'))
items.next.onclick()
assert.ok(run('current===second&&window.MV.visible()'))
assert.equal(context.document.fullscreenElement,context.document.documentElement)
items.audio.onended()
assert.ok(run('current===clip&&window.MV.visible()'))
items.prev.onclick()
assert.ok(run('current===second&&window.MV.visible()'))
run('mode=2;historyStack=[noVideo]')
items.next.onclick()
assert.ok(run('current===clip&&window.MV.visible()'))
items.prev.onclick()
assert.ok(run('current===second&&window.MV.visible()&&historyStack[0]===noVideo'))
items.backMV.onclick()
assert.equal(items.next.title,'下一首')
assert.equal(items.prev.title,'上一首')
run('mode=0;historyStack=[];view=[clip];window.MV.open(clip)')
items.next.onclick()
assert.ok(run('current!==clip&&window.MV.visible()&&active(current).mv.length'))
items.backMV.onclick()
run('view=[clip,noVideo];choose(clip,false)')
items.audio.currentTime=20
arrow('ArrowLeft')
assert.equal(items.audio.currentTime,15)
arrow('ArrowRight')
assert.equal(items.audio.currentTime,20)
arrow('ArrowRight',true)
assert.ok(run('current===noVideo'))
arrow('ArrowLeft',true)
assert.ok(run('current===clip'))
items.next.onclick()
assert.ok(run('current===noVideo&&!window.MV.visible()'))
console.log('MV queue skips audio-only songs and variants, wraps, retains fullscreen and isolates random history.')
const animations=[]
items.mvCurtain.animate=items.playerBar.animate=(frames,options)=>{
 const a={frames,options,cancel(){this.cancelled=true}}
 animations.push(a)
 return a
}
context.window.matchMedia=()=>({matches:false})
run('window.MV.open(clip)')
items.fullMV.onclick()
const beforeReturn=20
assert.equal(items.audio.currentTime,0)
items.backMV.onclick()
items.backMV.onclick()
assert.equal(animations.length,1)
assert.equal(items.mvStage.hidden,false)
assert.ok(classes.has('mvLeaving'))
assert.equal(animations[0].frames[1].opacity,1)
animations[0].onfinish()
assert.equal(context.document.fullscreenElement,null)
assert.equal(items.mvStage.hidden,true)
assert.equal(animations[1].frames[1].opacity,0)
assert.equal(animations[0].options.duration+animations[1].options.duration,420)
assert.equal(items.audio.currentTime,beforeReturn)
assert.ok(run('current===noVideo'))
assert.equal(items.audio.paused,false)
run('window.MV.open(clip)')
assert.ok(animations[1].cancelled&&animations[2].cancelled)
context.window.onkeydown({key:'Escape',target:{tagName:'SELECT'},preventDefault(){}})
const interrupted=animations.at(-1)
run('window.MV.open(clip)')
interrupted.onfinish()
assert.ok(interrupted.cancelled&&!items.mvStage.hidden)
context.window.matchMedia=()=>({matches:true})
items.audio.paused=true
items.backMV.onclick()
assert.equal(items.mvStage.hidden,true)
assert.ok(run('current===noVideo'))
assert.equal(items.audio.currentTime,20)
const oldPlay=items.audio.play,oldPause=items.audio.pause
items.audio.play=()=>{items.audio.paused=false;return Promise.resolve()}
items.audio.pause=()=>{items.audio.paused=true}
items.audio.currentTime=47
const savedSong=context.localStorage.lastSong,savedVariants=context.localStorage.variants
run('view=[clip,second];window.MV.open(clip)')
assert.equal(items.audio.currentTime,0)
assert.equal(items.audio.paused,false)
items.next.onclick()
items.audio.currentTime=13
assert.equal(context.localStorage.lastSong,savedSong)
assert.equal(context.localStorage.variants,savedVariants)
items.backMV.onclick()
assert.ok(run('current===noVideo'))
assert.equal(items.audio.paused,true)
assert.equal(items.audio.currentTime,47)
items.mvReturn.value='current';items.mvReturn.onchange()
run('view=[clip,second];window.MV.open(clip)')
items.next.onclick()
items.audio.currentTime=39
items.backMV.onclick()
assert.ok(run('current===second'))
assert.equal(items.audio.currentTime,39)
assert.equal(items.audio.paused,false)
assert.equal(context.localStorage.lastSong,context.second.id)
items.mvReturn.value='original';items.mvReturn.onchange()
items.audio.play=oldPlay;items.audio.pause=oldPause
assert.equal(animations.length,4)
assert.ok(!classes.has('mvLeaving'))
console.log('MV return transition, fullscreen, interruption and reduced motion passed.')
items.all.onclick()
context.window.matchMedia=()=>({matches:false})
const original=run('current')
const initialSource=items.audio.src
const originalVolume=items.audio.volume
assert.ok(arrow('ArrowDown'))
assert.ok(run('candidate===view[(view.indexOf(current)+1)%view.length]'))
assert.ok(arrow('ArrowDown',false,items.list,true))
assert.ok(run('candidate===view[(view.indexOf(current)+2)%view.length]'))
assert.ok(arrow('ArrowUp'))
assert.ok(run('candidate===view[(view.indexOf(current)+1)%view.length]'))
assert.equal(items.list.scrollTop,run('displayRows.indexOf(candidate)')*84)
assert.equal(items.audio.volume,originalVolume)
assert.equal(items.audio.src,initialSource)
timeouts.get(5000)()
checkCenter()
const randomPick=()=>key('F2','F2')
const previousPick=()=>context.window.onkeydown({key:'F2',shiftKey:true,target:{},preventDefault(){}})
previousPick()
assert.equal(run('candidate'),null)
randomPick()
const firstPick=run('candidate')
assert.ok(firstPick&&firstPick!==original)
assert.equal(items.audio.src,initialSource)
assert.equal(items.list.scrollTop,run('displayRows.indexOf(candidate)')*84)
const slideToPick=run('listSlide')
assert.ok(slideToPick)
assert.equal(slideToPick.id,'songRows')
assert.ok(slideToPick.frames.every(frame=>frame.opacity===undefined))
assert.ok(parseFloat(items.songRows.style.height)<items.list.clientHeight+11*84)
items.list.onscroll()
assert.ok(!slideToPick.cancelled)
randomPick()
assert.notEqual(run('candidate'),firstPick)
const nextSlide=run('listSlide')
slideToPick.onfinish()
assert.equal(run('listSlide'),nextSlide)
const secondPick=run('candidate')
randomPick()
previousPick()
assert.equal(run('candidate'),secondPick)
previousPick()
assert.equal(run('candidate'),firstPick)
assert.equal(items.list.scrollTop,run('displayRows.indexOf(candidate)')*84)
assert.equal(items.audio.src,initialSource)
previousPick()
assert.equal(run('candidate'),firstPick)
const oldDeadline=timeouts.get(5000)
assert.ok(oldDeadline)
items.list.onwheel()
assert.notEqual(timeouts.get(5000),oldDeadline)
items.list.onpointerdown()
items.list.scrollTop+=84
items.list.onscroll()
assert.ok(!timeouts.has(5000))
windowEvents.pointerup()
timeouts.get(5000)()
assert.equal(run('candidate'),null)
assert.equal(run('current'),original)
checkCenter()
items.list.onscroll()
assert.ok(!timeouts.has(5000))
previousPick()
assert.equal(run('candidate'),firstPick)
timeouts.get(5000)()
checkCenter()
const keptRow=run('renderedRows.get(last+3)')
items.list.scrollTop+=168
items.list.onscroll()
assert.ok(run('[...renderedRows.values()]').includes(keptRow))
items.list.scrollTop-=84
items.list.onscroll()
assert.ok(run('[...renderedRows.values()]').includes(keptRow))
timeouts.get(5000)()
checkCenter()
assert.equal(run('listSlide.options.duration'),440)
items.list.scrollTop+=8400
items.list.onscroll()
timeouts.get(5000)()
checkCenter()
const outgoing=run('outgoingRows')
assert.equal(outgoing.animation.frames[0].opacity,1)
assert.equal(run('listSlide.frames[0].opacity'),undefined)
assert.ok(Math.abs(parseFloat(outgoing.style.top))<items.list.clientHeight+5*84)
assert.equal(run('listSlide.options.duration'),620)
items.list.onscroll()
run('listSlide.onfinish()')
assert.ok(outgoing.removed)
for(const [code,value] of [['Enter','Enter'],['Space',' ']]){
 randomPick()
 const pick=run('candidate')
 key(code,value)
 assert.equal(run('current'),pick)
 assert.equal(items.audio.src,run('active(current).audio'))
 assert.ok(!timeouts.has(5000))
 checkCenter()
}
randomPick()
items.list.onwheel()
items.next.onclick()
assert.equal(run('candidate'),null)
assert.ok(!timeouts.has(5000))
checkCenter()
items.query.value=tag
items.query.oninput()
if(run('view.includes(current)'))run('choose(songs.find(s=>!view.includes(s)),false)')
const filteredTop=items.list.scrollTop
randomPick()
assert.ok(run('view.includes(candidate)'))
timeouts.get(5000)()
assert.equal(items.list.scrollTop,filteredTop)
assert.equal(items.query.value,tag)
items.all.onclick()
context.window.matchMedia=()=>({matches:true})
console.log('Random preview, keyboard confirmation, drag, idle return and filtered position passed.')
run('choose(view.find(s=>!s.group),false)')
const clicked=run('[...renderedRows.entries()].find(([i])=>displayRows[i]!==current&&!displayRows[i].header)')
assert.ok(clicked)
items.list.onpointerdown()
windowEvents.pointermove({buttons:0})
assert.equal(run('listHeld'),false)
const beforeClick=run('current'),beforeSrc=items.audio.src
clicked[1].onclick({detail:1})
assert.equal(run('current'),beforeClick)
assert.equal(items.audio.src,beforeSrc)
assert.equal(items.title.textContent,run("nameOf(candidate,'Title')"))
assert.ok(timeouts.has(5000))
timeouts.get(5000)()
assert.equal(items.title.textContent,run("nameOf(current,'Title')"))
clicked[1].onclick({detail:1})
clicked[1].onclick({detail:2})
assert.equal(run('displayRows.indexOf(current)'),clicked[0])
assert.equal(run('renderedRows.get('+clicked[0]+')'),clicked[1])
assert.ok(!timeouts.has(5000))
items.list.onpointerdown()
windowEvents.lostpointercapture()
assert.equal(run('listHeld'),false)
run('cancelBrowse()')
run("songs=[{duration:30},{},{duration:90}].map((s,id)=>({...s,id,text:''}))")
sortBy('shortest')
assert.equal(run('view.map(s=>s.id).join()'),'0,2,1')
sortBy('longest')
assert.equal(run('view.map(s=>s.id).join()'),'2,0,1')
console.log('Romanized title/artist order, display independence, duration sorting and missing times passed.')

run('window.osuLibrary={maps:2,errors:0,songs:[{...active(current),id:"new-root",versionOf:null,audio:"file:///new.wav"},{...active(current),versionOf:"new-root"}]}')
const originalAudio=items.audio.src
items.audio.currentTime=42
run('load()')
assert.equal(run('current.id'),'new-root')
assert.equal(items.audio.src,originalAudio)
assert.equal(items.audio.currentTime,42)
console.log('Library refresh preserves playback when an imported version becomes the group root.')
run('window.osuLibrary.songs[1].copyOf="new-root"; load()')
assert.equal(run('songs.length'),1)
assert.equal(run('songs[0].aliases.length'),1)
assert.equal(items.variant.hidden,true)
assert.match(items.stats.textContent,/1 首歌曲 · 1 个音频版本/)
run('fav.add("removed"); window.osuLibrary.songs[0].formerCopies=["removed"]; load()')
assert.equal(run('fav.has("new-root") && !fav.has("removed")'),true)
assert.equal(run('songs[0].aliases.includes("removed")'),true)
assert.match(items.stats.textContent,/1 首歌曲 · 1 个音频版本/)
