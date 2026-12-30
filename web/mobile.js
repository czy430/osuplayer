// Management messages never leave the desktop loopback connection.
;(()=>{
 const el=id=>document.getElementById('mobile'+id)
 const host=el('Host'),port=el('Port'),toggle=el('Toggle'),status=el('Status')
 let active=false,loaded=false,busy=false,next
 function rows(container,records,actions){
  container.replaceChildren()
  if(!records.length)container.textContent='暂无'
  for(const {name,id} of records){
   const line=document.createElement('div'),label=document.createElement('span')
   line.className='settingRow'
   label.textContent=name+' · '+id.slice(0,8)
   line.append(label)
   for(const [action,text] of actions){
    const button=document.createElement('button')
    button.textContent=text
    button.onclick=()=>send(action,id)
    line.append(button)
   }
   container.append(line)
  }
 }
 let dirty=false
 window.syncMobileLists=()=>{
  if(busy){dirty=true;return}
  if(active)send('playlists')
 }
 function send(action='status',id){
  if(!window.mvDecoder){status.textContent='请通过桌面播放器开启服务';return}
  if(busy){if(action!=='status')next=[action,id];return}
  busy=true
  const ws=new WebSocket(window.mvDecoder)
  const timeout=setTimeout(()=>ws.close(),12000)
  let received=false
  ws.onopen=()=>ws.send('mobile:'+JSON.stringify({action,id,playlists:['start','playlists'].includes(action)?window.Playlists?.snapshot():undefined,host:host.value.trim(),port:port.value}))
  ws.onmessage=e=>{
   received=true
   ws.close()
   const data=JSON.parse(e.data)
   if(data.error){status.textContent=data.error;return}
   if(!loaded||data.active){
    host.value=data.host||data.addresses[0]||''
    port.value=data.port
    el('Addresses').replaceChildren(...data.addresses.map(ip=>new Option(ip,ip)))
    loaded=true
   }
   host.disabled=port.disabled=active=data.active
   toggle.disabled=false
   toggle.textContent=active?'关闭服务':'开启服务'
   status.textContent=active?'已开启 · 证书指纹 '+data.pin+'　仅允许与手机显示编号一致的请求。':'服务已关闭'
   rows(el('Pending'),data.pending,[['approve','允许'],['reject','拒绝']])
   rows(el('Devices'),data.devices,[['revoke','撤销']])
  }
  ws.onclose=()=>{
   clearTimeout(timeout)
   if(!received)status.textContent='未连接本机服务'
   busy=false
   if(next){const args=next;next=null;send(...args)}
   else if(dirty){dirty=false;window.syncMobileLists()}
  }
 }
 toggle.onclick=()=>send(active?'stop':'start')
 document.querySelector('[aria-controls="mobileSettings"]').addEventListener('click',()=>send())
 setInterval(()=>{if(active&&!el('Settings').hidden&&document.getElementById('panel').open)send()},2000)
})()
