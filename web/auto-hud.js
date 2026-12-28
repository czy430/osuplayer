// Local Auto estimates only. Reuse digit elements and change just the glyphs that moved.
window.AutoHud=(()=>{
 function create(data,events){
  const {images,overlap,hp}=data
  function counter(id,family){
   const root=$(id)
   root.replaceChildren()
   const slots=[]
   let last=''
   return value=>{
    if(value===last)return
    last=value
    root.setAttribute('aria-label',value)
    while(slots.length>value.length)slots.pop().remove()
    Array.from(value).forEach((char,i)=>{
     if(!slots[i]){
      const slot=document.createElement('span')
      slots.push(slot);root.append(slot)
      if(i)slot.style.marginLeft=-(overlap[family]||0)/40+'em'
     }
     const slot=slots[i]
     if(slot.dataset.char===char)return
     slot.dataset.char=char
     const key=family+'-'+({'.':'dot','%':'percent','×':'x'}[char]||char)
     slot.textContent=char
     if(!images[key])return
     const img=new Image()
     img.alt=char
     img.onerror=()=>{
      if(img.parentNode!==slot)return
      if(char==='×'){slot.replaceChildren();slot.style.marginLeft='0';return}
      slot.textContent=char
     }
     img.src=images[key]
     slot.replaceChildren(img)
    })
   }
  }
  const score=counter('autoScore','score'),combo=counter('autoCombo','combo'),accuracy=counter('autoAccuracy','score')
  const bar=$('autoHealth'),fill=$('autoLife'),marker=$('autoMarker')
  // Keep transparent margins. Both layers use the same SD coordinate system.
  const x=px=>100*px/695+'%',y=px=>100*px/75+'%'
  let width=645,height=50
  function alignMarker(){
   marker.style.left=x(5+width*Number(bar.getAttribute('aria-valuenow'))/100)
   marker.style.top=y(16+height/2)
  }
  for(const [node,key] of [[bar,'scorebar-bg'],[fill,'scorebar-colour'],[marker,'scorebar-marker']]){
   node.style.backgroundSize=node.style.width=node.style.height=''
   node.style.backgroundImage=''
   node.classList.toggle('skinned',!!images[key])
   if(images[key]){
    const img=new Image()
    img.onload=()=>{
     if(!node.style.backgroundImage.includes(images[key]))return
     const scale=window.AutoRender.textureScale(images[key])
     const w=img.naturalWidth*scale,h=img.naturalHeight*scale
     if(node===bar)node.style.backgroundSize=x(w)+' '+y(h)
     else{
      node.style.width=x(w);node.style.height=y(h)
      if(node===fill){width=w;height=h;alignMarker()}
     }
    }
    img.onerror=()=>{
     if(node.style.backgroundImage.includes(images[key])){
      node.style.backgroundImage='';node.classList.remove('skinned')
     }
    }
    node.style.backgroundImage='url("'+images[key]+'")'
    img.src=images[key]
   }
  }
  // Compute from the chart clock so seeks, retries and pauses reproduce the same HP.
  let previous=-1,health=-1
  return (count,t)=>{
   if(count!==previous){
    combo(String(count)+(images['combo-x']?'×':''))
    score(String(Math.round(1000000*count/events.length)).padStart(8,'0'))
    accuracy('100.00%')
    if(count===previous+1&&count&&motionAllowed()&&$('autoCombo').animate){
     $('autoCombo').animate([{transform:'scale(1.09)'},{transform:'scale(1)'}],{duration:130,easing:'ease-out'})
    }
    previous=count
   }
   const gap=count&&count<events.length?events[count].t-events[count-1].t:0
   const drain=gap&&gap<2400?Math.max(0,t-events[count-1].t)*(hp+2)/1800:0
   const next=Math.round((100-drain)*10)/10
   if(health===next)return
   health=next
   bar.setAttribute('aria-valuenow',health)
   fill.style.clipPath='inset(0 '+(100-health)+'% 0 0)'
   alignMarker()
  }
 }
 return {create}
})()
