;(()=>{
 $('songsFolder').textContent=window.osuLibrary?.root||'未检测到'
 $('lazerFolder').textContent=window.osuLibrary?.lazer||'未检测到'
 const keep=$('keepPackages')
 keep.checked=prefs.keepPackages==='1'
 function policy(){
  $('cataloguePolicy').textContent=(keep.checked?'成功导入后保留 .osz':'成功导入后删除对应 .osz')+' · 可在设置中更改'
 }
 keep.onchange=()=>{prefs.keepPackages=keep.checked?'1':'0';policy()}
 policy()
 if(!window.videoBridge)return
 const socket=new WebSocket(window.mvDecoder)
 const actions={changeLazer:'lazer',refresh:'rebuild',scanPackages:'scan',catalogueImport:'scan',changeSongs:'songs',changeDownloads:'downloads'}
 function disable(value){
  for(const id of Object.keys(actions))$(id).disabled=value
  keep.disabled=value
 }
 function status(message){
  $('importStatus').textContent=$('catalogueImportStatus').textContent=message
 }
 let revision=0, timer
 function reloadIndex(next){
  const script=document.createElement('script')
  script.src='.cache/library.js?v='+Date.now()
  script.charset='utf-8'
  script.onload=()=>{
   script.remove()
   revision=next
   load()
   window.dispatchEvent(new Event('libraryupdated'))
   disable(socket.readyState!==1)
   toast('曲库已更新')
  }
  script.onerror=()=>{
   script.remove()
   disable(socket.readyState!==1)
   status('曲库已更新，请刷新播放器页面')
  }
  document.head.append(script)
 }
 for(const [id,action] of Object.entries(actions))$(id).onclick=()=>{
  if(socket.readyState!==1)return
  disable(true)
  status(action==='rebuild'?'正在扫描谱面目录…':action==='scan'?'正在检测下载目录…':'请选择文件夹…')
  socket.send('imports:'+action+(action==='scan'&&keep.checked?'-keep':''))
 }
 socket.onopen=()=>socket.send('imports:status')
 socket.onmessage=event=>{
  const data=JSON.parse(event.data)
  $('importFolder').textContent=data.folder
  $('songsFolder').textContent=data.songs||'未检测到'
  $('lazerFolder').textContent=data.lazer||'未检测到'
  $('catalogueImport').title='检测 '+data.folder+' 中的 .osz 文件'
  status(data.status)
  $('importLog').replaceChildren(...data.log.map(message=>{
   const row=document.createElement('li')
   row.textContent=message
   return row
  }))
  clearTimeout(timer)
  disable(data.busy||data.revision!==revision)
  if(data.busy)timer=setTimeout(()=>socket.send('imports:status'),1000)
  else if(data.revision!==revision)reloadIndex(data.revision)
 }
 socket.onclose=()=>{
  clearTimeout(timer)
  disable(true)
  status('曲库服务未连接，请通过 osu-player.cmd 重新启动')
 }
 window.addEventListener('pagehide',e=>{if(!e.persisted)socket.close()})
})()
