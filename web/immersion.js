// Immersive playback borrows the MV renderer without entering its playlist.
window.Immersion=(()=>{
 const enter=$('immerse'),exitButton=$('exitImmersion'),option=$('immerseMV')
 const controls=document.querySelectorAll('body > header,body > main,#playerBar')
 let enabled=false
 option.checked=prefs.immerseMV==='1'
 option.onchange=()=>{prefs.immerseMV=option.checked?'1':'0'}

 function sync(track){
  if(enabled)window.MV.background(option.checked?track:null)
 }
 function exit(){
  if(!enabled)return
  enabled=false
  document.body.classList.remove('immersive')
  exitButton.hidden=true
  for(const el of controls)el.inert=false
  window.MV.fadeBackground()
  enter.focus({preventScroll:true})
 }
 function begin(){
  if(enabled||!current||window.MV.visible())return
  returnToPlaying()
  enabled=true
  for(const el of controls)el.inert=true
  document.body.classList.add('immersive')
  exitButton.hidden=false
  exitButton.focus({preventScroll:true})
  sync(active(current))
 }
 function handleKey(e){
  if(e.code==='KeyI'&&!window.MV.visible()&&e.target.tagName!=='SELECT'){
   e.preventDefault()
   if(!e.repeat)(enabled?exit:begin)()
   return true
  }
  if(!enabled)return false
  if(e.key==='Escape'||e.key==='Enter'){
   e.preventDefault()
   exit()
   return true
  }
  // Keep playback shortcuts active, but never focus the hidden search field.
  return e.key==='/'||e.key==='F2'||e.key==='ArrowUp'||e.key==='ArrowDown'
 }
 enter.onclick=begin
 exitButton.onclick=exit
 return {sync,exit,handleKey}
})()
