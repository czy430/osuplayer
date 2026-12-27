// Search metadata locally. The browser handles the user's login on osu.ppy.sh.
;(()=>{
 const form=$('catalogueForm'), panel=$('cataloguePanel')
 const socket=window.videoBridge?.session
 function offline(){
  $('saveOAuth').disabled=$('clearOAuth').disabled=true
  $('oauthState').textContent='请通过 osu-player.cmd 启动'
 }
 const installed=new Map()
 function indexInstalled(){
  installed.clear()
  for(const track of window.osuLibrary?.songs||[]){
   const id=track.setId||track.folder?.match(/^([1-9]\d*)(?:\s|$)/)?.[1]
   if(!id)continue
   const key=String(id)
   if(!installed.has(key))installed.set(key,[])
   installed.get(key).push(track)
  }
 }
 indexInstalled()
 window.addEventListener('libraryupdated',()=>{
  indexInstalled()
  for(const el of document.querySelectorAll('.localActions[data-set]')){
   localActions({id:el.dataset.set},el,el===$('previewLocal'))
  }
 })
 function localActions(item,container,all=false){
  container.dataset.set=String(item.id)
  const tracks=installed.get(String(item.id))||[]
  const badge=document.createElement('small')
  badge.className=tracks.length?'installed':'missing'
  badge.textContent=tracks.length?'已安装':'未安装'
  container.replaceChildren(badge)
  for(const track of all?tracks:tracks.slice(0,1)){
   const play=document.createElement('button')
   play.textContent=all&&tracks.length>1?'▶ '+(track.versions?.join(' / ')||track.Title):'▶ 本地播放'
   play.title=track.folder
   play.onclick=()=>{
    if(preview.open)preview.close()
    panel.close()
    playLocalMap(track)
   }
   container.append(play)
  }
 }
 let savedId=''
 function oauthResponse(data){
  if(data.id!==undefined)savedId=data.id
  $('oauthState').textContent=savedId?'已保存 · '+savedId:'配置关键词搜索'
  $('clientId').value=savedId
  $('saveOAuth').disabled=false
  $('clearOAuth').disabled=!savedId
  $('oauthNotice').textContent=data.error||data.message||''
  if(data.message&&savedId)browse()
 }
 function configure(action){
  if(socket?.readyState!==1)return offline()
  const data={action}
  if(action==='save'){
   data.id=$('clientId').value.trim()
   data.secret=$('clientSecret').value.trim()
   if(!data.id||!data.secret){
    $('oauthNotice').textContent='请填写 Client ID 和 Client Secret'
    return
   }
  }
  $('clientSecret').value=''
  $('saveOAuth').disabled=$('clearOAuth').disabled=true
  $('oauthNotice').textContent=action==='save'?'正在验证…':'正在清除…'
  socket.send('oauth:'+JSON.stringify(data))
 }
 $('saveOAuth').onclick=()=>configure('save')
 $('clearOAuth').onclick=()=>configure('clear')
 panel.onclose=()=>{$('clientSecret').value=''}
 const preview=$('mapPreview')
 $('previewClose').onclick=()=>preview.close()
 function officialLink(link,item){
  link.href='https://osu.ppy.sh/beatmapsets/'+item.id
  link.target='_blank'
  link.rel='noopener noreferrer'
  link.textContent='官网 ↗'
 }
 function names(item,title,artist){
  const display=key=>($('language').checked&&item[key+'Unicode'])||item[key]||item[key+'Unicode']||'—'
  title.textContent=display('title')
  artist.textContent=display('artist')+' · by '+item.creator
 }
 $('language').addEventListener('change',()=>{
  for(const row of $('browseList').children)row.updateNames()
 })
 function showPreview(item){
  $('previewCover').src='https://assets.ppy.sh/beatmaps/'+item.id+'/covers/cover.jpg'
  names(item,$('previewTitle'),$('previewArtist'))
  officialLink($('previewSite'),item)
  localActions(item,$('previewLocal'),true)
  $('previewDiffs').replaceChildren(...(item.difficulties||[]).map(d=>{
   const row=document.createElement('div')
   const name=document.createElement('b'), stats=document.createElement('small')
   name.textContent='★ '+(d.difficulty_rating?.toFixed(2)??'–')+'   '+d.version
   stats.textContent=[d.mode,clock(d.total_length||0),'AR '+d.ar,'CS '+d.cs,'OD '+d.accuracy,'HP '+d.drain].join(' · ')
   row.append(name,stats)
   return row
  }))
  preview.showModal()
 }
 function result(item){
  const row=document.createElement('article')
  const image=document.createElement('img')
  image.loading='lazy'
  image.alt=''
  image.referrerPolicy='no-referrer'
  image.src='https://assets.ppy.sh/beatmaps/'+item.id+'/covers/card.jpg'
  image.onerror=()=>image.style.visibility='hidden'
  const detail=document.createElement('div')
  const title=document.createElement('b'), artist=document.createElement('span'), stats=document.createElement('small')
  row.updateNames=()=>names(item,title,artist)
  row.updateNames()
  const stars=[...new Set(item.stars.map(n=>n.toFixed(1)))].join('–')
  stats.textContent=[item.status,item.length&&clock(item.length),item.bpm&&item.bpm+' BPM',
   item.count&&item.count+' 难度',stars&&'★ '+stars].filter(Boolean).join('  ·  ')
  detail.append(title,artist,stats)
  const link=document.createElement('a')
  const local=document.createElement('section')
  local.className='localActions'
  localActions(item,local)
  officialLink(link,item)
  const button=document.createElement('button')
  button.textContent='详情'
  button.onclick=()=>showPreview(item)
  row.append(image,detail,local,button,link)
  return row
 }
 let page='', term='', pending=null
 function browse(more=false){
  const list=$('browseList'), status=$('browseStatus')
  if(!socket||socket.readyState!==1){
   status.textContent='本地服务未连接，可使用官网搜索'
   return
  }
  if(pending)pending.close()
  if(!more){
   term=$('beatmapQuery').value.trim()
   page=''
   list.replaceChildren()
   list.scrollTop=0
  }
  $('browseMore').hidden=true
  status.textContent='正在查询 osu! 官网…'
  const ws=pending=new WebSocket(window.mvDecoder)
  ws.onopen=()=>ws.send('browse:'+JSON.stringify({query:term,cursor:page}))
  ws.onclose=()=>{
   if(ws===pending){
    pending=null
    status.textContent='查询中断，请重试'
   }
  }
  ws.onmessage=e=>{
   if(ws!==pending)return
   pending=null
   ws.close()
   const data=JSON.parse(e.data)
   if(data.error){status.textContent=data.error;return}
   list.append(...data.items.map(result))
   status.textContent=list.childElementCount?'已显示 '+list.childElementCount+' 个谱面集':'没有找到匹配的谱面集'
   page=data.cursor||''
   $('browseMore').hidden=!page
  }
 }
 $('browseMore').onclick=()=>browse(true)
 $('catalogue').onclick=()=>{
  panel.showModal()
  if(!$('browseList').childElementCount&&!pending)browse()
 }
 $('catalogueClose').onclick=()=>panel.close()
 form.onsubmit=event=>{
  if(event?.submitter!==$('externalSearch')){
   event.preventDefault()
   browse()
   return
  }
  const input=$('beatmapQuery'), query=input.value.trim()
  const id=query.match(/^(?:https:\/\/osu\.ppy\.sh\/(?:beatmapsets|s)\/)?(\d+)(?:[/?#].*)?$/i)
  form.action='https://osu.ppy.sh/beatmapsets'+(id?'/'+id[1]:'')
  input.name=id||!query?'':'q'
 }
 if(socket){
  socket.onmessage=event=>{
   const data=JSON.parse(event.data)
   if(data.oauth)oauthResponse(data.oauth)
  }
  socket.onclose=offline
  socket.onopen=()=>socket.send('oauth:status')
  if(socket.readyState===1)socket.onopen()
 }else offline()
})()
