const assert=require('node:assert/strict')
const fs=require('node:fs'),vm=require('node:vm')
const elements={},sent=[],sockets=[],played=[]
function element(){
 return {addEventListener(type,fn){this[type]=fn},dataset:{},children:[],replaceChildren(...children){this.children=children},
  append(...children){this.children.push(...children)},showModal(){this.open=true},close(){this.open=false}}
}
const $=id=>elements[id]??=element()
const session={readyState:1,send:msg=>sent.push(msg)}
const library={songs:[{folder:'2099753 test',id:'first'},{folder:'renamed',setId:2099753,id:'second'}]}
vm.runInNewContext(fs.readFileSync('web/catalogue.js','utf8'),{
 $,window:{videoBridge:{session},osuLibrary:library,addEventListener(){}},playLocalMap:track=>played.push(track.id),
 WebSocket:class{constructor(){sockets.push(this)} send(msg){this.msg=msg} close(){}},
 document:{createElement:element}
})
$('beatmapQuery').value='2099753'
$('catalogue').onclick()
const ws=sockets.at(-1)
ws.onopen()
assert.equal(JSON.parse(ws.msg.slice(7)).query,'2099753')
ws.onmessage({data:JSON.stringify({items:[{id:2099753,stars:[3,6],title:'<test>',titleUnicode:'原名',artistUnicode:'歌手',artist:'Artist'},{id:55,stars:[],title:'<test>'}]})})
const [installed,missing]=$('browseList').children
assert.equal(installed.children[1].children[0].textContent,'<test>')
$('language').checked=true
$('language').change()
assert.equal(installed.children[1].children[0].textContent,'原名')
assert.match(installed.children[1].children[1].textContent,/歌手/)
const site=installed.children[4]
assert.equal(site.href,'https://osu.ppy.sh/beatmapsets/2099753')
assert.equal(site.target,'_blank')
assert.equal(site.onclick,undefined)
assert.equal(installed.children[2].children[0].textContent,'已安装')
assert.equal(missing.children[2].children[0].textContent,'未安装')
assert.equal(missing.children[2].children.length,1)
installed.children[2].children[1].onclick()
assert.equal($('cataloguePanel').open,false)
installed.children[3].onclick()
assert.equal($('mapPreview').open,true)
assert.equal($('previewSite').href,site.href)
$('previewLocal').children[2].onclick()
assert.equal($('mapPreview').open,false)
assert.deepEqual(played,['first','second'])
missing.children[3].onclick()
assert.equal($('previewLocal').children.length,1)
assert.deepEqual(sent,['oauth:status'])
$('clientId').value='123'
$('clientSecret').value='dummy'
$('saveOAuth').onclick()
assert.equal($('clientSecret').value,'')
assert.equal(JSON.parse(sent.at(-1).slice(6)).action,'save')
session.onmessage({data:JSON.stringify({oauth:{id:'123'}})})
$('clearOAuth').onclick()
assert.equal(sent.at(-1),'oauth:{"action":"clear"}')
for(const [query,suffix] of [['2099753','/2099753'],['https://osu.ppy.sh/beatmapsets/123#osu/456','/123'],['星空',''],['https://example.com/','']]){
 $('beatmapQuery').value=query
 $('catalogueForm').onsubmit({submitter:$('externalSearch')})
 assert.equal($('catalogueForm').action,'https://osu.ppy.sh/beatmapsets'+suffix)
 assert.equal($('beatmapQuery').name,suffix?'':'q')
}
