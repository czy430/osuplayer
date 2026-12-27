// Both 2x modes predict subpixel luminance and preserve bilinear chroma.
window.createSuperResolution=(canvas,weights)=>{
 const gl=canvas.getContext('webgl2',{alpha:false,antialias:false,depth:false,stencil:false})
 if(!gl||!weights)throw Error('WebGL2 unavailable')
 function compile(fragment){
  const program=gl.createProgram()
  function shader(type,source){
   const part=gl.createShader(type)
   gl.shaderSource(part,source)
   gl.compileShader(part)
   if(!gl.getShaderParameter(part,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(part))
   gl.attachShader(program,part)
   gl.deleteShader(part)
  }
  shader(gl.VERTEX_SHADER,'#version 300 es\n'+
  'void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0.,1.);}')
  shader(gl.FRAGMENT_SHADER,'#version 300 es\n'+fragment)
  gl.linkProgram(program)
  if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program))
  gl.useProgram(program)
  return program
 }
 const program=compile([
  'precision highp float;',
  'uniform highp sampler2D frame;',
  'uniform vec4 kernel[36], bias[4], dense[16], offset;',
  'out vec4 color;',
  'const vec3 luma=vec3(0.299,0.587,0.114);',
  'void main(){',
  ' ivec2 size=textureSize(frame,0);',
  ' ivec2 outPixel=ivec2(gl_FragCoord.xy);',
  ' outPixel.y=size.y*2-1-outPixel.y;',
  ' ivec2 p=outPixel/2;',
  ' int phase=(outPixel.x&1)+2*(outPixel.y&1);',
  ' float center=dot(texelFetch(frame,p,0).rgb,luma);',
  ' float lo=center,hi=center;',
  ' vec4 a=bias[0],b=bias[1],c=bias[2],d=bias[3];',
  ' for(int i=0;i<9;i++){',
  '  if(i==4)continue;',
  '  ivec2 q=clamp(p+ivec2(i%3,i/3)-1,ivec2(0),size-1);',
  '  float y=dot(texelFetch(frame,q,0).rgb,luma);',
  '  lo=min(y,lo);hi=max(y,hi);',
  '  a+=kernel[i*4]*(y-center);b+=kernel[i*4+1]*(y-center);',
  '  c+=kernel[i*4+2]*(y-center);d+=kernel[i*4+3]*(y-center);',
  ' }',
  ' int j=phase*4;',
  ' float delta=dot(max(a,0.),dense[j])+dot(max(b,0.),dense[j+1])',
  '            +dot(max(c,0.),dense[j+2])+dot(max(d,0.),dense[j+3])-offset[phase];',
  ' vec3 rgb=texture(frame,(vec2(outPixel)+0.5)/(vec2(size)*2.)).rgb;',
  ' float y=clamp(center+delta,lo,hi);',
  ' color=vec4(rgb+(y-dot(rgb,luma)),1.);',
  '}'
 ].join('\n'))
 const set=(name,values)=>gl.uniform4fv(gl.getUniformLocation(program,name),new Float32Array(values))
 set('kernel[0]',weights.input.map((_,i)=>weights.input[(i%16)*9+Math.floor(i/16)]))
 set('bias[0]',weights.bias)
 set('dense[0]',weights.output)
 set('offset',weights.offset)
 const texture=gl.createTexture()
 gl.bindTexture(gl.TEXTURE_2D,texture)
 for(const p of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,p,gl.LINEAR)
 for(const p of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,p,gl.CLAMP_TO_EDGE)
 let width=0,height=0,quality
 return (source,w,h,hq=false)=>{
  if(gl.isContextLost())throw Error('WebGL context lost')
  gl.activeTexture(gl.TEXTURE0)
  gl.bindTexture(gl.TEXTURE_2D,texture)
  if(w!==width||h!==height){
   canvas.width=w*2
   canvas.height=h*2
   gl.viewport(0,0,w*2,h*2)
   gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,null)
   width=w
   height=h
  }
  gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,gl.RGBA,gl.UNSIGNED_BYTE,source)
  if(hq){
   quality??=createQualityPass(gl,compile,window.srHQ)
   return quality(w,h)
  }
  gl.useProgram(program)
  gl.bindFramebuffer(gl.FRAMEBUFFER,null)
  gl.viewport(0,0,w*2,h*2)
  gl.drawArrays(gl.TRIANGLES,0,3)
 }
}

// Run the deeper 5x5 network once per input pixel. The four RGBA channels
// hold reconstructed luminance in top-left, top-right, bottom-left, bottom-right order.
function createQualityPass(gl,compile,weights){
 if(!weights)throw Error('HQ weights missing')
 const inference=compile(`
 precision highp float;
 uniform highp sampler2D frame;
 uniform vec4 kernel[150],bias[6],hiddenWeights[72],hiddenBias[3],dense[12],offset;
 out vec4 phases;
 const vec3 luma=vec3(0.299,0.587,0.114);
 void main(){
  ivec2 size=textureSize(frame,0);
  ivec2 p=ivec2(gl_FragCoord.xy);
  float center=dot(texelFetch(frame,p,0).rgb,luma);
  float lo=center,hi=center;
  vec2 slope=vec2(0.);
  vec4 a[6];
  for(int k=0;k<6;k++)a[k]=bias[k];
  for(int i=0;i<25;i++){
   if(i==12)continue;
   ivec2 q=clamp(p+ivec2(i%5,i/5)-2,ivec2(0),size-1);
   float y=dot(texelFetch(frame,q,0).rgb,luma);
   lo=min(y,lo);hi=max(y,hi);
   if(i==11)slope.x-=y;
   if(i==13)slope.x+=y;
   if(i==7)slope.y-=y;
   if(i==17)slope.y+=y;
   for(int k=0;k<6;k++)a[k]+=kernel[i*6+k]*(y-center);
  }
  vec4 b[3];
  for(int k=0;k<3;k++)b[k]=hiddenBias[k];
  for(int i=0;i<24;i++){
   float value=max(a[i/4][i%4],0.);
   for(int k=0;k<3;k++)b[k]+=hiddenWeights[i*3+k]*value;
  }
  vec4 result=vec4(center)-offset;
  for(int i=0;i<12;i++)result+=dense[i]*max(b[i/4][i%4],0.);
  // Anchor predictions to a local plane to reduce overshoot on gradients.
  vec4 planar=center+(slope.x*vec4(-1,1,-1,1)+slope.y*vec4(-1,-1,1,1))*.125;
  phases=clamp(mix(planar,result,.5),lo,hi);
 }`)
 function matrix(name,data,cols){
  const rows=data.length/cols
  const packed=data.map((_,i)=>data[(i%rows)*cols+Math.floor(i/rows)])
  gl.uniform4fv(gl.getUniformLocation(inference,name+'[0]'),new Float32Array(packed))
 }
 matrix('kernel',weights.input,25)
 matrix('hiddenWeights',weights.hidden,24)
 matrix('dense',weights.output,12)
 for(const name of ['bias','hiddenBias','offset']){
  gl.uniform4fv(gl.getUniformLocation(inference,name==='offset'?name:name+'[0]'),new Float32Array(weights[name]))
 }
 const resolve=compile(`
 precision highp float;
 uniform highp sampler2D frame, predictions;
 out vec4 color;
 void main(){
  ivec2 size=textureSize(frame,0);
  ivec2 pixel=ivec2(gl_FragCoord.xy);
  pixel.y=size.y*2-1-pixel.y;
  int phase=(pixel.x&1)+2*(pixel.y&1);
  float y=texelFetch(predictions,pixel/2,0)[phase];
  vec3 rgb=texture(frame,(vec2(pixel)+.5)/(vec2(size)*2.)).rgb;
  color=vec4(rgb+(y-dot(rgb,vec3(.299,.587,.114))),1.);
 }`)
 gl.uniform1i(gl.getUniformLocation(resolve,'predictions'),1)
 const buffer=gl.createFramebuffer(),predictions=gl.createTexture()
 gl.activeTexture(gl.TEXTURE1)
 gl.bindTexture(gl.TEXTURE_2D,predictions)
 gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST)
 gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST)
 let width=0,height=0
 return (w,h)=>{
  gl.bindFramebuffer(gl.FRAMEBUFFER,buffer)
  if(w!==width||h!==height){
   gl.activeTexture(gl.TEXTURE1)
   gl.bindTexture(gl.TEXTURE_2D,predictions)
   gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,null)
   gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,predictions,0)
   if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('HQ target unavailable')
   width=w
   height=h
  }
  gl.viewport(0,0,w,h)
  gl.useProgram(inference)
  gl.drawArrays(gl.TRIANGLES,0,3)
  gl.bindFramebuffer(gl.FRAMEBUFFER,null)
  gl.viewport(0,0,w*2,h*2)
  gl.useProgram(resolve)
  gl.drawArrays(gl.TRIANGLES,0,3)
 }
}

// Avoid processing duplicate frames, including paused and sparse AVI frames.
window.videoSR=(()=>{
 const output=$('srVideo'), control=$('srMode'), info=$('srInfo')
 let draw, last, lastSource, failed=false, hqFailed=false
 control.value=['auto','2x','hq'].includes(prefs.videoSR)?prefs.videoSR:'off'
 function reset(){
  output.hidden=true
  info.textContent=''
  lastSource=last=null
 }
 function message(text){
  if(info.textContent!==text)info.textContent=text
 }
 control.onchange=()=>{
  prefs.videoSR=control.value
  reset()
  hqFailed=false
  failed=false
 }
 output.addEventListener('webglcontextlost',e=>{
  e.preventDefault()
  reset()
  failed=true
  message('显卡上下文丢失 · 原画')
 })
 output.addEventListener('webglcontextrestored',()=>{draw=null;failed=hqFailed=false;reset()})
 function frame(source,stamp){
  if(control.value==='off'||failed)return
  if(source.hidden){if(!output.hidden)reset();return}
  const w=source.videoWidth||source.width,h=source.videoHeight||source.height
  if(!w||!h)return
  const large=Math.max(w,h)>1280||Math.min(w,h)>720
  const auto=control.value==='auto'
  const fits=Math.min(window.innerWidth/w,window.innerHeight/h)*(window.devicePixelRatio||1)<=1
  if(large||(auto&&(Math.min(w,h)>=720||fits))){
   if(!output.hidden)reset()
   message(w+'×'+h+' · 原画')
   return
  }
  if(lastSource===source&&stamp===last)return
  try{
   draw??=window.createSuperResolution(output,window.srWeights)
   const hq=control.value==='hq'
   try{
    draw(source,w,h,hq&&!hqFailed)
   }catch(error){
    if(!hq||hqFailed||error.name==='SecurityError')throw error
    hqFailed=true
    draw(source,w,h,false)
   }
   lastSource=source
   last=stamp
   output.hidden=false
   message((hq&&hqFailed?'已回退普通 2× · ':'')+w+'×'+h+' → '+(w*2)+'×'+(h*2))
  }catch(error){
   reset()
   if(error.name==='SecurityError'&&source===$('movie')&&window.videoBridge)return 'compat'
   failed=true
   message('超分不可用 · 原画')
  }
 }
 return {frame,reset,unavailable(){
  reset()
  failed=true
  message('兼容解码不可用 · 原画')
 },show(hasVideo){
  reset()
  failed=false
  $('srControls').hidden=!hasVideo
 }}
})()
