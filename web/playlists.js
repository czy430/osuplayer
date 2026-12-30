// Playlists store song IDs in user order, independently of hearts and audio versions.
window.Playlists=(()=>{
 const panel=$('playlistPanel'),entries=$('plEntries'),name=$('plName'),search=$('plSearch')
 const byId=new Map()
 let lists=[],editing=null,target=null,invalid=false,connection=null,choices=[]
 try{
  lists=JSON.parse(prefs.playlists||'[]')
  if(!Array.isArray(lists)||!lists.every(l=>typeof l?.name==='string'&&Array.isArray(l.ids)&&l.ids.every(id=>typeof id==='string')))throw Error()
 }catch{lists=[];invalid=true}

 function tracks(list){return list.ids.map(id=>byId.get(id)).filter(Boolean)}
 function label(song){
  return nameOf(song,'Title')+(song.group?' · '+difficulty(song):'')+' — '+nameOf(song,'Artist')
 }
 function updateBar(){
  $('playlists').classList.toggle('active',!!playlist)
  $('playlistBar').hidden=!playlist
  $('playlistTitle').textContent=$('playlistTitle').title=playlist?.name||''
  $('playListAll').disabled=!playlist||!tracks(playlist).length
  $('addPlaylist').disabled=!current
  $('sort').options[0].textContent=playlist?'歌单顺序':'谱面顺序'
 }
 function save(next){
  try{
   if(invalid)throw Error()
   prefs.playlists=JSON.stringify(next)
   lists=next
   window.syncMobileLists?.()
   return true
  }catch{
   $('plNotice').textContent=invalid?'歌单数据无法读取，已保留原始数据。':'无法保存歌单，请检查本地存储空间。'
   return false
  }
 }
 function sync(){
  byId.clear()
  for(const s of songs){
   byId.set(s.id,s)
   for(const alias of s.aliases||[])byId.set(alias,s)
  }
  // A rescan may change the root ID. Keep unavailable songs for future scans.
  let changed=false
  for(const list of lists){
   const ids=[...new Set(list.ids.map(id=>byId.get(id)?.id||id))]
   if(ids.length!==list.ids.length||ids.some((id,i)=>list.ids[i]!==id)){
    list.ids=ids
    changed=true
   }
  }
  if(changed)save(lists)
  if(target)target=byId.get(target.id)||null
  updateBar()
  if(panel.open)show(editing)
 }
 function change(list,values){
  const next={...list,...values}
  if(!save(lists.map(l=>l===list?next:l)))return
  if(editing===list)editing=next
  if(playlist===list){
   playlist=next
   historyStack=[]
   updateBar()
   if(values.ids){
    $('sort').value=''
    filter(false)
   }
  }
  render()
  return true
 }
 function toggle(list,id){
  const ids=list.ids.includes(id)?list.ids.filter(key=>key!==id):[...list.ids,id]
  change(list,{ids})
 }
 function move(list,i,step){
  const ids=list.ids.slice(),j=i+step
  if(j<0||j>=ids.length)return
  ;[ids[i],ids[j]]=[ids[j],ids[i]]
  window.uiMotion.swap(entries,i,j,()=>change(list,{ids}))
 }
 function button(text,action,title=text){
  const el=document.createElement('button')
  el.textContent=text
  el.title=title
  el.setAttribute('aria-label',title)
  el.onclick=action
  return el
 }
 function row(text,sub){
  const box=document.createElement('div'),info=document.createElement('div')
  const main=document.createElement('b'),detail=document.createElement('small')
  main.textContent=main.title=text
  detail.textContent=detail.title=sub
  info.append(main,detail)
  box.append(info)
  return box
 }
 function activate(list){
  panel.close()
  tab(false,false,list)
 }
 function render(){
  const top=entries.scrollTop
  const rows=[]
  $('plNotice').textContent=''
  if(!editing){
   for(const list of lists){
    const el=row(list.name,list.ids.length+' 首歌曲')
    el.firstChild.className='clickable'
    if(target){
     const has=list.ids.includes(target.id)
     const action=button(has?'✓ 已添加':'＋ 添加',()=>toggle(list,target.id),has?'从此歌单移除':'添加到此歌单')
     action.setAttribute('aria-pressed',String(has))
     el.firstChild.onclick=action.onclick
     el.append(action)
    }else{
     el.firstChild.onclick=()=>activate(list)
     el.append(button('打开',()=>activate(list)),button('编辑',()=>show(list)))
    }
    rows.push(el)
   }
   if(!lists.length)rows.push('还没有歌单，在上方输入名称即可创建。')
  }else{
   const list=editing
   const words=search.value.trim().toLowerCase().split(/\s+/)
   $('plHint').textContent=list.ids.length+' 首歌曲 · 搜索添加，使用箭头调整播放顺序'
   if(words[0]){
    const included=new Set(list.ids)
    for(const s of songs){
     if(!words.every(w=>s.text.includes(w)))continue
     const el=row(nameOf(s,'Title'),nameOf(s,'Artist')+(s.group?' · '+difficulty(s):''))
     const has=included.has(s.id)
     const action=button(has?'✓ 已添加':'＋ 添加',()=>toggle(list,s.id),has?'从此歌单移除':'添加到此歌单')
     action.setAttribute('aria-pressed',String(has))
     el.append(action)
     rows.push(el)
     if(rows.length===100){$('plNotice').textContent='显示前 100 首，输入更多关键词可缩小范围。';break}
    }
    if(!rows.length)rows.push('没有匹配的歌曲')
   }else{
    list.ids.forEach((id,i)=>{
     const s=byId.get(id)
     const el=row((i+1)+'. '+(s?nameOf(s,'Title'):'歌曲暂不可用'),s?nameOf(s,'Artist')+(s.group?' · '+difficulty(s):''):'重新扫描曲库后可恢复')
     const up=button('↑',()=>move(list,i,-1),'上移'),down=button('↓',()=>move(list,i,1),'下移')
     up.disabled=i===0
     down.disabled=i===list.ids.length-1
     el.append(up,down,button('移除',()=>toggle(list,id)))
     rows.push(el)
    })
    if(!rows.length)rows.push('搜索曲库添加第一首歌，或在歌曲栏中右键加入歌单。')
   }
  }
  entries.replaceChildren(...rows)
  entries.scrollTop=top
 }
 function confirmDelete(on){
  $('plConfirm').hidden=!on
  $('plFoot').hidden=on||!editing
  $('plForm').inert=entries.inert=search.inert=on
  if(on)$('plCancel').focus()
 }
 function show(list=null){
  const back=editing||!$('collectionTools').hidden
  stopPreview()
  $('collectionTools').hidden=$('collectionFoot').hidden=true
  $('plImport').hidden=!!(target||list)
  $('plForm').hidden=false
  editing=list
  $('playlistHeading').textContent=list?'编辑歌单':target?'加入歌单':'我的歌单'
  $('plHint').textContent=target?label(target):'右键歌曲即可加入歌单，不会打断播放。'
  $('plBack').hidden=!list
  name.value=list?.name||''
  name.placeholder=list?'歌单名称':'新歌单名称'
  $('plSubmit').textContent=list?'保存名称':target?'新建并添加':'新建歌单'
  search.hidden=!list
  search.value=''
  entries.scrollTop=0
  confirmDelete(false)
  render()
  if(!panel.open)panel.showModal()
  else window.uiMotion.enter(entries,back?-14:14,0)
  if(list)search.focus()
  else if(!lists.length)name.focus()
 }
 function open(song=null,list=null){
  target=song
  show(list)
 }
 function stopPreview(){
  if(connection){
   connection.onmessage=connection.onclose=connection.onopen=null
   connection.close()
   connection=null
  }
  choices=[]
 }
 panel.onclose=stopPreview
 function selection(){
  const count=choices.filter(c=>c.box.checked).length
  $('dbApply').disabled=!count
  $('dbApply').textContent='导入所选（'+count+'）'
  $('dbAll').checked=count>0&&count===choices.length
  $('dbAll').indeterminate=count>0&&count<choices.length
 }
 const explanations={
  notFound:['未找到对应版本','当前曲库没有相同 MD5 的谱面。可能未安装、已删除或更新过。收藏夹只记录 MD5，无法据此还原歌名。请核对 Songs 目录，重新扫描后再试。'],
  missingAudio:['缺少主音频','找到了谱面，但未找到它指定的音频。请补齐文件后重新扫描曲库。'],
  samples:['使用分段音效','谱面将主音频设为 virtual，通过 Sample 事件播放片段。播放器暂不支持将片段合成为歌曲。'],
  virtual:['虚拟音频','谱面将主音频设为 virtual，没有可直接播放的主音频文件。'],
  noAudio:['未指定主音频','谱面缺少 AudioFilename，无法确定要播放的文件。'],
  path:['音频路径不可用','谱面指定的音频路径超出允许范围。请检查谱面目录和文件名。'],
  format:['音频格式不支持','播放器无法将该格式识别为主音频。'],
  unindexed:['曲库未收录','找到了谱面和音频，但曲库中没有对应歌曲。请在设置中重新扫描，若仍未收录，请检查文件格式和读取权限。'],
  empty:['缺少谱面标识','这条收藏记录没有 MD5，无法定位谱面。']
 }
 function missingDetails(items){
  const details=document.createElement('details')
  details.className='unmatched'
  details.onclick=e=>e.stopPropagation()
  const summary=document.createElement('summary')
  summary.textContent='查看 '+items.length+' 条未匹配记录及原因'
  details.append(summary)
  const sections=new Map()
  for(const item of items){
   if(!sections.has(item.reason)){
    const [title,help]=explanations[item.reason]||explanations.unindexed
    const section=document.createElement('section'),heading=document.createElement('strong')
    const intro=document.createElement('p')
    heading.textContent=title
    intro.textContent=help
    section.append(heading,intro)
    sections.set(item.reason,section)
    details.append(section)
   }
   const record=document.createElement('div')
   record.textContent='第 '+item.position+' 条'+(item.title?' · '+item.title:'')+
    (item.difficulty?' ['+item.difficulty+']':'')+(item.audio?' · '+item.audio:'')
   if(item.md5){
    const hash=document.createElement('code')
    hash.textContent='MD5 '+item.md5
    record.append(hash)
   }
   sections.get(item.reason).append(record)
  }
  return details
 }
 function preview(groups){
  const rows=[]
  for(const group of groups){
   const ids=[...new Set(tracks(group).map(s=>s.id))]
   const el=row(group.name,group.total+' 张谱面 · '+ids.length+' 首歌曲 · '+group.details.length+' 张未匹配')
   const box=document.createElement('input')
   box.type='checkbox'
   box.setAttribute('aria-label',group.name)
   box.disabled=!ids.length
   if(ids.length){
    box.checked=true
    box.onchange=selection
    choices.push({box,name:group.name,ids})
    el.className='collectionRow'
    el.onclick=e=>{if(e.target!==box)box.click()}
   }
   el.append(box)
   if(group.details.length)el.append(missingDetails(group.details))
   rows.push(el)
  }
  entries.replaceChildren(...rows)
  entries.scrollTop=0
  window.uiMotion.enter(entries)
  $('plNotice').textContent=!groups.length?'此文件没有收藏夹。':!choices.length?'没有可导入的歌曲。可展开未匹配记录查看原因。':'同曲合并，跳过未匹配谱面。重名时保留原歌单。'
  $('collectionFoot').hidden=!choices.length
  selection()
 }
 function requestCollections(manual){
  stopPreview()
  $('plImport').hidden=$('plForm').hidden=$('collectionFoot').hidden=true
  $('plBack').hidden=$('collectionTools').hidden=false
  $('playlistHeading').textContent='导入 osu! 收藏夹'
  $('plHint').textContent='读取 osu!stable 的 collection.db，仅导入本地曲库中的歌曲。'
  entries.replaceChildren()
  const notice=$('plNotice')
  notice.textContent=manual?'请选择 collection.db…':'正在匹配谱面，首次读取需要一些时间…'
  const offline=()=>{notice.textContent='曲库服务未连接，请重新启动播放器。'}
  if(!window.mvDecoder)return offline()
  const socket=connection=new WebSocket(window.mvDecoder)
  socket.onopen=()=>socket.send(manual?'collections:choose':'collections:auto')
  socket.onclose=offline
  socket.onmessage=e=>{
   stopPreview()
   const data=JSON.parse(e.data)
   if(data.error)notice.textContent=data.error
   else preview(data.groups)
  }
 }
 $('plImport').onclick=$('dbAuto').onclick=()=>requestCollections(false)
 $('dbChoose').onclick=()=>requestCollections(true)
 $('dbAll').onchange=()=>{
  for(const c of choices)c.box.checked=$('dbAll').checked
  selection()
 }
 $('dbApply').onclick=()=>{
  const added=[]
  let skipped=0
  const existing=new Map(lists.map(l=>[l.name.toLowerCase(),l]))
  for(const c of choices){
   if(!c.box.checked)continue
   const base=Array.from(c.name).slice(0,48).join('').trim()||'未命名收藏夹'
   let title=base,n=1,other
   while((other=existing.get(title.toLowerCase()))){
    if(other.ids.length===c.ids.length&&other.ids.every((id,i)=>id===c.ids[i]))break
    const suffix=' ('+(++n)+')'
    title=Array.from(base).slice(0,48-suffix.length).join('')+suffix
   }
   if(other){skipped++;continue}
   const item={name:title,ids:c.ids}
   added.push(item)
   existing.set(title.toLowerCase(),item)
  }
  if(added.length&&!save([...added,...lists]))return
  show()
  $('plNotice').textContent='已导入 '+added.length+' 个歌单'+(skipped?'，跳过 '+skipped+' 个相同歌单':'')
 }
 $('plForm').onsubmit=e=>{
  e.preventDefault()
  const value=name.value.trim()
  if(!value||lists.some(l=>l!==editing&&l.name.toLowerCase()===value.toLowerCase())){
   $('plNotice').textContent=value?'已有同名歌单，请换一个名称。':'请输入歌单名称。'
   name.focus()
   return
  }
  if(editing){
   if(editing.name!==value)change(editing,{name:value})
   if(editing.name===value)$('plNotice').textContent='名称已保存'
   return
  }
  const list={name:value,ids:target?[target.id]:[]}
  if(save([list,...lists]))show(target?null:list)
 }
 search.oninput=()=>{entries.scrollTop=0;render()}
 $('plBack').onclick=()=>show()
 $('plClose').onclick=()=>panel.close()
 $('plDelete').onclick=()=>confirmDelete(true)
 $('plCancel').onclick=()=>confirmDelete(false)
 $('plRemove').onclick=()=>{
  if(!editing||$('plConfirm').hidden)return
  if(!save(lists.filter(l=>l!==editing)))return
  if(playlist===editing)tab(false)
  show()
 }
 $('plOpen').onclick=()=>activate(editing)
 $('playlists').onclick=()=>open()
 $('addPlaylist').onclick=()=>{if(current)open(inspecting||current)}
 $('editList').onclick=()=>open(null,playlist)
 $('playListAll').onclick=()=>{
  $('query').value=''
  historyStack=[]
  filter()
  if(view.length)choose(view[0],true)
 }
 sync()
 return {open,updateBar,sync,tracks,snapshot:()=>lists.map(l=>({name:l.name,ids:tracks(l).map(s=>s.id)}))}
})()
