// All controls use the original media timeline so seeks and storyboards stay aligned.
window.playbackSpeed=(()=>{
 const presets={dt:[1.5,false],nc:[1.5,true],ht:[.75,false],dc:[.75,true]}
 const panel=$('speedPanel'),speed=$('speedControl'),pitch=$('pitchControl')
 let rate=Number(prefs.playbackRate),follow=prefs.pitchMode==='follow'
 if(!(rate>=.5&&rate<=2))rate=1
 const rounded=n=>String(Number(n.toFixed(2)))
 const shift=()=>follow?12*Math.log2(rate):0
 let auto=null
 function apply(){
  if(auto){
   window.AutoMods.speed(audio,auto)
   return
  }
  audio.defaultPlaybackRate=rate
  audio.playbackRate=rate
  audio.preservesPitch=!follow
  if('mozPreservesPitch' in audio)audio.mozPreservesPitch=!follow
  if('webkitPreservesPitch' in audio)audio.webkitPreservesPitch=!follow
  const video=$('movie')
  video.defaultPlaybackRate=rate
  video.playbackRate=rate
 }
 function refresh(){
  const semitones=shift()
  const label=rounded(rate)+'×'
  let preset=''
  for(const [id,[r,p]] of Object.entries(presets)){
   const match=rate===r&&follow===p
   $(id).setAttribute('aria-pressed',String(match))
   if(match)preset=id.toUpperCase()+' '
  }
  $('speedButton').textContent=preset+label
  $('speedButton').classList.toggle('modified',rate!==1)
  $('speedButton').title='倍速与变调 · '+label+' · '+(follow?'随速度变调':'保持原调')
  $('keepPitch').setAttribute('aria-pressed',String(!follow))
  $('followPitch').setAttribute('aria-pressed',String(follow))
  speed.value=Math.round(rate*100)
  pitch.value=semitones.toFixed(2)
  speed.style.setProperty('--pct',(rate-.5)/1.5*100+'%')
  pitch.style.setProperty('--pct',(semitones+12)/24*100+'%')
  $('speedText').textContent=label
  $('pitchText').textContent=(semitones>0?'+':'')+rounded(semitones)+' 半音'
  const track=current&&active(inspecting||current)
  const bpm=track?.bpm
  const bpmLabel=bpm?rounded(bpm.main*rate)+' BPM':''
  if(bpm){
   const range=bpm.low===bpm.high?'':' ('+rounded(bpm.low*rate)+'–'+rounded(bpm.high*rate)+')'
   $('tempo').textContent=(rate===1?'':bpm.main+' → ')+bpmLabel+range
  }
  const duration=track?.duration||audio.duration
  $('speedSummary').textContent=[bpmLabel,Number.isFinite(duration)?clock(duration/rate):''].filter(Boolean).join(' · ')
 }
 function update(r,p){
  rate=Math.min(2,Math.max(.5,r))
  follow=p
  prefs.playbackRate=String(rate)
  prefs.pitchMode=follow?'follow':'keep'
  apply()
  refresh()
 }
 for(const [id,values] of Object.entries(presets))$(id).onclick=()=>update(...values)
 speed.oninput=()=>update(+speed.value/100,follow)
 $('slower').onclick=()=>update((Math.round(rate*100)-5)/100,follow)
 $('faster').onclick=()=>update((Math.round(rate*100)+5)/100,follow)
 $('keepPitch').onclick=()=>update(rate,false)
 $('followPitch').onclick=()=>update(rate,true)
 const tune=n=>update(2**(n/12),true)
 pitch.oninput=()=>tune(+pitch.value)
 $('pitchDown').onclick=()=>tune(shift()-1)
 $('pitchUp').onclick=()=>tune(shift()+1)
 $('normalSpeed').onclick=()=>update(1,false)
 $('speedButton').onclick=()=>{refresh();panel.showModal()}
 $('speedClose').onclick=()=>panel.close()
 audio.onloadedmetadata=()=>{apply();refresh()}
 apply()
 refresh()
 return {apply,refresh,setAuto(mods){auto=mods;apply()}}
})()
