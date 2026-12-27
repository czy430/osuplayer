// Short, interruptible accents. Playback, scrolling and MV fades own their own timelines.
window.uiMotion=(()=>{
 const running=new WeakMap()
 function play(el,frames,duration,delay=0){
  if(!el?.animate)return
  running.get(el)?.cancel()
  if(!motionAllowed())return
  const animation=el.animate(frames,{duration,delay,easing:'cubic-bezier(.2,.72,.24,1)',fill:'backwards'})
  running.set(el,animation)
 }
 function enter(el,x=0,y=8,delay=0){
  play(el,[{translate:x+'px '+y+'px',opacity:.65},{translate:'0 0',opacity:1}],210,delay)
 }
 function pop(el){
  play(el,[{scale:'.84'},{scale:'1.09',offset:.52},{scale:'1'}],235)
 }
 function track(direction){
  enter($('title'),direction*16,0)
  enter($('artist'),direction*12,0,25)
  enter($('trackMeta'),0,7,45)
 }
 const nav=$('all').parentElement
 function indicator(){
  const active=nav?.querySelector('.active')
  if(!active?.offsetWidth)return
  nav.classList.add('sliding')
  nav.style.setProperty('--tab-left',active.offsetLeft+'px')
  nav.style.setProperty('--tab-width',active.offsetWidth+'px')
 }
 if(nav){
  indicator()
  if(window.ResizeObserver)new ResizeObserver(indicator).observe(nav)
  else window.addEventListener('resize',indicator)
 }
 // Windows animates the outer frame. Ease the new layout once, without
 // resizing WebView, decoding images or changing the video timeline per frame.
 if(window.innerWidth){
  let width=window.innerWidth,height=window.innerHeight
  let full=!!document.fullscreenElement,frame=0
  function settle(){
   frame=0
   const w=window.innerWidth,h=window.innerHeight,on=!!document.fullscreenElement
   if(!w||!h)return
   const dx=w-width,dy=h-height,changed=full!==on
   width=w;height=h;full=on
   if(!motionAllowed()||(!changed&&Math.abs(dx)<100&&Math.abs(dy)<60))return
   const direction=changed?(on?1:-1):Math.sign(dx+dy)
   const amount=Math.min(1,Math.max(changed ? .36 : 0,Math.abs(dx)/w,Math.abs(dy)/h)*1.7)
   const duration=direction>0?315:265
   function ease(el,x,y,zoom){
    const delta=amount*direction
    const start=running.get(el)?.playState==='running' ? getComputedStyle(el).transform :
     'translate('+x*delta+'px,'+y*delta+'px) scale('+(1-zoom*delta)+')'
    play(el,[{transform:start},{transform:'none'}],duration)
   }
   if(!$('mvStage').hidden){
    // One transform for the whole video/Storyboard stack keeps both aligned.
    ease($('mvScreen'),0,0,-.016*direction)
    return
   }
   if(document.body.classList.contains('immersive')){
    ease($('wallFrame'),0,0,-.018*direction)
    return
   }
   ease($('detail'),23,2,.032)
   ease($('library'),-23,2,.032)
   ease(nav.parentElement,0,-9,0)
   ease($('playerBar'),0,12,0)
  }
  function resize(){
   if(!frame)frame=window.requestAnimationFrame(settle)
  }
  // WebView2 can announce fullscreen a frame before the host changes bounds.
  // Only the final viewport resize should start a transition.
  window.addEventListener('resize',resize)
 }
 // Snapshot only mounted rows, never the entire library or its image nodes.
 function positions(){
  const rows=new Map()
  const {scrollTop,clientHeight}=$('list')
  for(const [i,el] of renderedRows){
   const y=edge+i*height-scrollTop
   if(y<=-height||y>=clientHeight)continue
   const entry=displayRows[i]
   if(!entry)continue
   rows.set(entry.header?entry.header[0].group:entry,{el,y})
  }
  return rows
 }
 function transition(update,direction=0){
  if(!motionAllowed()){update();return}
  const before=positions()
  update()
  let n=0
  for(const [key,{el,y}] of positions()){
   const old=before.get(key)
   if(!direction&&old){
    const dy=old.y-y
    if(Math.abs(dy)<1)continue
    if(Math.abs(dy)<=height*2){
     play(el,[{translate:'0 '+dy+'px'},{translate:'0 0'}],245)
     continue
    }
   }
   enter(el,direction*22,direction?0:9,Math.min(n++,5)*12)
  }
  if(!view.length)enter($('listFrame'))
 }
 function tabChange(update,from,to){
  transition(update,Math.sign(to.offsetLeft-from.offsetLeft)||0)
  indicator()
  if(from!==to)enter($('count'),0,5)
 }
 function swap(container,i,j,update){
  if(!motionAllowed()||!container.children[i]?.getBoundingClientRect){update();return}
  const top=k=>container.children[k].getBoundingClientRect().top
  const first=top(i),second=top(j)
  if(!update())return
  const dy1=first-top(j),dy2=second-top(i)
  for(const [k,dy] of [[j,dy1],[i,dy2]]){
   play(container.children[k],[{translate:'0 '+dy+'px'},{translate:'0 0'}],225)
  }
 }
 return {enter,pop,track,transition,tabChange,swap}
})()
