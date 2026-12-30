const assert=require('node:assert/strict')
const fs=require('node:fs')
const vm=require('node:vm')
const songs=['A','B','C'].map(id=>({id,Title:id,Artist:'artist',audio:'file:///'+id,group:id==='A'?null:'group'}))
const prefs={favorites:'["A"]',sort:'Title'}
function setup(){
 const items={}
 function element(){
  return {style:{setProperty(){}},classList:{toggle(){}},children:[],value:'',clientHeight:500,scrollTop:0,
   append(...nodes){this.children.push(...nodes)},replaceChildren(...nodes){this.children=nodes},
   get firstChild(){return this.children[0]||{replaceWith(){}}},lastChild:{append(){}},
   replaceWith(){},querySelector(){return {}},setAttribute(k,v){this[k]=v},focus(){},
   showModal(){this.open=true},close(){this.open=false},play(){return Promise.resolve()},pause(){}}
 }
 const $=id=>items[id]??=element()
 $('sort').options=[{}]
 let socket
 const context=vm.createContext({localStorage:prefs,navigator:{},Image:class{},Intl,console,
  WebSocket:class{constructor(){socket=this} send(message){this.sent=message} close(){}},
  window:{osuLibrary:{songs,maps:3,errors:0},addEventListener(){},matchMedia:()=>({matches:true})},
  document:{getElementById:$,createElement:element,createDocumentFragment:element,querySelectorAll(){return []}}})
 const run=s=>vm.runInContext(s,context)
 for(const f of ['web/player.js','web/motion.js','web/playlists.js'])run(fs.readFileSync(f,'utf8'))
 const submit=value=>{$('plName').value=value;$('plForm').onsubmit({preventDefault(){}})}
 const row=i=>$('plEntries').children[i].children
 function collections(groups,manual=false){
  run("window.mvDecoder='ws://local'")
  $('playlists').onclick()
  $('plImport').onclick()
  if(manual)$('dbChoose').onclick()
  socket.onopen()
  assert.equal(socket.sent,manual?'collections:choose':'collections:auto')
  socket.onmessage({data:JSON.stringify({groups})})
 }
 return {$,run,submit,row,collections}
}
const first=setup()
first.$('addPlaylist').onclick()
first.submit('One')
first.submit(' one ')
assert.match(first.$('plNotice').textContent,/同名/)
first.submit('Two')
assert.deepEqual(JSON.parse(prefs.playlists).map(l=>l.ids),[['A'],['A']])
first.row(0)[1].onclick()
first.$('playlists').onclick()
first.row(0)[2].onclick()
first.submit('Mix')
first.$('plSearch').value='artist'
first.$('plSearch').oninput()
first.row(1)[1].onclick()
first.row(2)[1].onclick()
first.$('plSearch').value=''
first.$('plSearch').oninput()
first.row(1)[1].onclick()
assert.deepEqual(JSON.parse(prefs.playlists)[0],{name:'Mix',ids:['C','B']})
const {$,run,row}=setup()
assert.deepEqual(JSON.parse(run('JSON.stringify(window.Playlists.snapshot()[0])')),{name:'Mix',ids:['C','B']})
$('playlists').onclick()
row(0)[1].onclick()
assert.equal(run('current.id'),'A')
assert.equal(run('displayRows.map(s=>s.id).join()'),'C,B')
$('playListAll').onclick()
assert.equal(run('current.id'),'C')
$('next').onclick()
assert.equal(run('current.id'),'B')
$('next').onclick()
assert.equal(run('current.id'),'C')
run("window.osuLibrary.songs=[{...songs[2],id:'new'},{...songs[2],versionOf:'new'}]; load()")
assert.deepEqual(JSON.parse(prefs.playlists)[0].ids,['new','B'])
$('next').onclick()
assert.equal(run('current.id'),'new')
run("window.osuLibrary.songs.push({id:'B',Title:'B',audio:'file:///B'});load()")
assert.equal(run('view.length'),2)
$('editList').onclick()
row(0)[3].onclick()
assert.equal(run('view[0].id'),'B')
$('plDelete').onclick()
$('plCancel').onclick()
assert.equal(run('playlist.name'),'Mix')
$('plDelete').onclick()
$('plRemove').onclick()
assert.equal(run('playlist'),null)
assert.equal($('sort').value,'Title')
assert.deepEqual(JSON.parse(prefs.playlists),[{name:'One',ids:['A']}])
assert.deepEqual(JSON.parse(prefs.favorites),['A'])
const importer=setup()
const groups=[
 {name:'One',ids:['C','B','B'],total:3,details:[]},
 {name:'Two',ids:['A'],total:1,details:[]},
 {name:'Empty',ids:[],total:2,details:[
  {reason:'notFound',position:1,md5:'a'.repeat(32)},
  {reason:'missingAudio',position:2,title:'Test',difficulty:'Hard',audio:'missing.mp3'}]}
]
importer.collections(groups)
assert.equal(JSON.parse(prefs.playlists).length,1)
assert.equal(importer.row(2)[1].disabled,true)
const details=importer.row(2)[2]
assert.match(details.children[0].textContent,/2 条未匹配/)
assert.match(details.children[1].children[2].firstChild.textContent,/a{32}/)
assert.match(details.children[2].children[2].textContent,/第 2 条.*Test.*Hard.*missing.mp3/)
importer.$('dbAll').checked=false
importer.$('dbAll').onchange()
assert.equal(importer.$('dbApply').disabled,true)
importer.row(0)[1].checked=true
importer.row(0)[1].onchange()
importer.$('dbApply').onclick()
const saved=JSON.parse(prefs.playlists)
assert.deepEqual(saved,[{name:'One (2)',ids:['C','B']},{name:'One',ids:['A']}])
importer.collections(groups.slice(0,1),true)
importer.$('dbApply').onclick()
assert.deepEqual(JSON.parse(prefs.playlists),saved)
