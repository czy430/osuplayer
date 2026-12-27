const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict')
const elements={},draws=[],prefs={}
const $=id=>elements[id]??={hidden:true,addEventListener(name,fn){this[name]=fn}}
const window={innerWidth:1920,innerHeight:1080,videoBridge:{}}
const ctx=vm.createContext({window,$,prefs})
for(const file of ['sr-weights','sr-hq','super-resolution'])vm.runInContext(fs.readFileSync('web/sr/'+file+'.js','utf8'),ctx)
assert.equal(window.srHQ.input.length,25*24)
assert.equal(window.srHQ.hidden.length,24*12)
assert.equal(window.srHQ.output.length,12*4)
assert.equal(window.srWeights.input.length,144)
assert.equal(window.srWeights.output.length,64)
let fail=false,failHQ=false
window.createSuperResolution=()=>(source,w,h,hq)=>{
 if(fail)throw {name:'SecurityError'}
 if(hq&&failHQ)throw Error('HQ unavailable')
 draws.push([w,h,hq])
}
const {videoSR:sr}=window,mode=$('srMode'),out=$('srVideo')
const movie=Object.assign($('movie'),{videoWidth:576,videoHeight:324,hidden:false})
sr.show(true)
sr.frame(movie,0)
assert.equal(draws.length,0)
mode.value='auto';mode.onchange()
assert.equal(prefs.videoSR,'auto')
sr.frame(movie,0);sr.frame(movie,0)
assert.deepEqual(draws,[[576,324,false]])
assert.equal(out.hidden,false)
assert.match($('srInfo').textContent,/1152×648/)
window.innerWidth=480
sr.frame(movie,0)
assert.equal(out.hidden,true)
window.innerWidth=1920
const compat={width:1280,height:720,hidden:false}
sr.frame(compat,1)
assert.equal(draws.length,1)
mode.value='2x';mode.onchange()
sr.frame(compat,1)
assert.equal(out.hidden,false)
assert.equal(draws.length,2)
out.webglcontextlost({preventDefault(){}})
assert.equal(out.hidden,true)
out.webglcontextrestored()
sr.frame(compat,1)
assert.equal(out.hidden,false)
compat.hidden=true
sr.frame(compat,2)
assert.equal(out.hidden,true)
sr.frame({width:1920,height:1080},0)
assert.equal(draws.length,3)
mode.value='hq';mode.onchange()
assert.equal(prefs.videoSR,'hq')
sr.frame(movie,1);sr.frame(movie,1)
assert.equal(draws.length,4)
assert.deepEqual(draws.at(-1),[576,324,true])
failHQ=true
sr.frame(movie,2)
assert.deepEqual(draws.at(-1),[576,324,false])
assert.match($('srInfo').textContent,/回退普通/)
assert.equal(out.hidden,false)
fail=true
assert.equal(sr.frame(movie,3),'compat')
sr.frame({width:320,height:240},3)
assert.equal(out.hidden,true)
assert.match($('srInfo').textContent,/原画/)
sr.show(false)
assert.equal($('srControls').hidden,true)
