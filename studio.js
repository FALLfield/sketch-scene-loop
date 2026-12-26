import {Store} from './state.js'
import {glb} from './glb.js'
import * as viewport from './viewport.js'

const $=selector=>document.querySelector(selector)
const icons={
  new:'M14 3H5v18h14v-13L14 3ZM14 3v6h5M9 14.5h6M12 11.5v6',
  import:'M3 18V5h6l2 3h9v3M3 19l3-8h16l-3 8H3Z',
  export:'M4 15v5h16v-5M12 15V3M7 8l5-5 5 5',
  scene:'M2 19l7-12 5 8 3-5 5 9H2ZM15 5a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  slides:'M2 4h20M4 4v12h16V4M12 16v2l-5 3M12 18l5 3',
  undo:'M8 6l-5 5 5 5M3 11h11q6 0 6 6v1',
  redo:'M16 6l5 5-5 5M21 11H10q-6 0-6 6v1',
  cliff:'M2 18l4-8L5 7l7-4 9 3-3 5-1 5-6 5-9-3ZM5 7l7 3 9-4M12 10l-1 11M6 10l1 3-2 6',
  path:'M3 21C5 11 19 14 14 9S11 4 12 3M12 21c1-8 12-8 6-13s-4-4-4-5',
  arch:'M3 20V11a9 9 0 0 1 18 0v9h-5v-9a4 4 0 0 0-8 0v9H3ZM2 12h7m6 0h7M10 3l1 4m3-4-1 4',
  pillar:'M5 3h14v3H5zM7 6l1 2v9l-2 1H5v3h14v-3h-1l-2-1V8l1-2M8 8h8M7 17h10M11 10v5',
  modify:'M4 3l16 9-7 1 4 7-3 1.5-4-7L5 20Z',
  erase:'M4 17a2 2 0 0 1 0-3L14 4a2 2 0 0 1 3 0l4 4a2 2 0 0 1 0 3L11 21H8l-4-4ZM8 10l7 7M11 21h10',
  accept:'M4 12l5 5L20 6',
  reject:'M6 6l12 12M18 6 6 18',
  sync:'M2 7V3h4M18 3h4v4M2 17v4h4m12 0h4v-4M5 8h4l1-2h4l1 2h4v9H5zM9.5 12.5a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0',
  align:'M4 8h16M4 16h16M8 4L4 8l4 4m8 0 4 4-4 4'
}
for(const el of document.querySelectorAll('[data-icon]')){
  if(el.hasAttribute('aria-label')) el.title=el.getAttribute('aria-label')
  el.insertAdjacentHTML('afterbegin','<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+icons[el.dataset.icon]+'"/></svg>')
}
const canvas=$('#sketch')
const ctx=canvas.getContext('2d')
let state={rev:-1,strokes:[],entities:{}}
let scale=1, offsetX=0, offsetY=0, ratio=1
let view='persp',mode='progressive',level=1,tool='path'
let selection=null, hover=null, active=null, gesture=null, frame=0
const store=new Store()
const ink='#1E232A',blue='#3562A6',navy='#24467A',rust='#C4552D'

function resize(){
  const w=canvas.clientWidth,h=canvas.clientHeight
  ratio=Math.max(1.5,Math.min(devicePixelRatio,2))
  canvas.width=w*ratio
  canvas.height=h*ratio
  const gutter=canvas.getBoundingClientRect().bottom-$('.brushes').getBoundingClientRect().top+8
  scale=Math.min((w-10)/1000,(h-gutter)/800)
  offsetX=(w-1000*scale)/2
  offsetY=(h-gutter-800*scale)/2
  requestPaint()
}
const observer=new ResizeObserver(resize)
observer.observe(canvas)
observer.observe($('.brushes'))

function point(e){
  const r=canvas.getBoundingClientRect()
  return [(e.clientX-r.left-offsetX)/scale,(e.clientY-r.top-offsetY)/scale]
}
function penPath(points,path=new Path2D()){
  const last=points.length-1
  path.moveTo(...points[0])
  for(let i=1;i<last;i++){
    const [x,y]=points[i]
    const [u,v]=points[i+1]
    path.quadraticCurveTo(x,y,(x+u)/2,(y+v)/2)
  }
  path.lineTo(...points[last])
  return path
}
function curve(points){
  ctx.stroke(penPath(points))
}

// Cache the exact smoothed subpaths, including visibility gaps. Painting and
// picking share this geometry. The control bounds only cull distant candidates.
const geometry=new WeakMap()
function strokeGeometry(s){
  if(geometry.has(s)) return geometry.get(s)
  const path=new Path2D()
  let start=0
  for(const end of [...s.breaks,s.points.length]){
    penPath(s.breaks.length?s.points.slice(start,end):s.points,path)
    start=end
  }
  let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity
  for(const [x,y] of s.points){
    left=Math.min(left,x);right=Math.max(right,x)
    top=Math.min(top,y);bottom=Math.max(bottom,y)
  }
  const result={path,left,right,top,bottom}
  geometry.set(s,result)
  return result
}
function strokeStyle(s,selected,focused){
  const proposal=s.status==='proposed'
  const weight=(focused?Math.max(s.weight,2.4)+1.1:s.weight)+(selected?.45:0)+(s.status==='accepted'?.8:0)
  ctx.lineWidth=Math.max(weight,(selected?2:s.status==='raw'?.45:proposal?.85:1.15)/scale)
  const dash=s.level===3?[4,3.3]:[7,4]
  ctx.setLineDash(proposal&&!focused?dash.map(x=>x*Math.max(1,.72/scale)):[])
}

function requestPaint(){
  if(!frame) frame=requestAnimationFrame(paint)
}
// On compact projections leave the body available for XZ dragging.
function grip(key,sheet=state){
  const pos=key && sheet.handles?.[key]
  if(!pos) return null
  const [x,y]=pos
  const short=sheet.view==='persp' && (sheet.foot_y[key]-y)*scale<38
  return [x,y-(short?13/scale:0)]
}
function paint(){
  frame=0
  ctx.setTransform(1,0,0,1,0,0)
  ctx.clearRect(0,0,canvas.width,canvas.height)
  ctx.setTransform(scale*ratio,0,0,scale*ratio,offsetX*ratio,offsetY*ratio)
  ctx.lineCap=ctx.lineJoin='round'
  const conflict=state.conflict
  const drag=gesture?.moving?gesture:null
  const sheet=drag?.preview??state
  const id=drag?drag.entity_id:active||selection
  viewport.highlight(id)
  if(state.view==='side' && conflict){
    ctx.strokeStyle=rust
    ctx.globalAlpha=.18
    ctx.lineWidth=14
    const stroke=state.strokes.find(s=>s.id===conflict.stroke_id)
    if(stroke) curve(stroke.points)
  }
  for (const s of sheet.strokes){
    if(gesture?.erase?.has(s.id)) continue
    const selected=s.entity_id===id || s.entity_id===selection
    const focused=hover?.id===s.id
    const proposal=s.status==='proposed'
    const raw=s.status==='raw'
    const color=s.status==='human'?ink:s.status==='accepted'?navy:blue
    ctx.strokeStyle=focused || selected?rust:color
    ctx.globalAlpha=focused?1:selected?.98:raw?.58:proposal?[0,.9,.81,.68][s.level]:.97
    strokeStyle(s,selected,focused && tool!=='erase')
    ctx.stroke(strokeGeometry(s).path)
  }
  ctx.setLineDash([])
  ctx.globalAlpha=1
  if(tool==='modify'){
    for(const key of new Set([selection,id])){
      const pos=grip(key,sheet)
      if(!pos) continue
      const [x,y]=sheet.handles[key]
      const stem=drag?.handle?drag.stem:(y-pos[1])*scale
      ctx.save()
      ctx.translate(x,y)
      ctx.scale(1/scale,1/scale)
      if(stem){
        ctx.strokeStyle=rust
        ctx.lineWidth=1.5
        ctx.beginPath()
        ctx.moveTo(0,0);ctx.lineTo(0,-stem)
        ctx.stroke()
        ctx.translate(0,-stem)
      }
      ctx.strokeStyle='#fffdf6'
      ctx.lineWidth=2
      ctx.fillStyle=rust
      ctx.beginPath()
      ctx.arc(0,0,7,0,2*Math.PI)
      ctx.fill()
      ctx.stroke()
      ctx.lineWidth=1.5
      ctx.beginPath()
      ctx.moveTo(-2,-1.5);ctx.lineTo(0,-3.5);ctx.lineTo(2,-1.5)
      ctx.moveTo(-2,1.5);ctx.lineTo(0,3.5);ctx.lineTo(2,1.5)
      ctx.stroke()
      ctx.restore()
    }
  }
  ctx.lineWidth=Math.max(2.5,1.2/scale)
  ctx.strokeStyle=ink
  if(gesture && !gesture.erase && !drag && gesture.points.length>1){
    ctx.strokeStyle=ink
    curve(gesture.points)
  }
}
function hit([x,y],proposalsOnly=false,layer=null){
  ctx.save()
  ctx.resetTransform()
  ctx.lineCap=ctx.lineJoin='round'
  let best=null,limit=8/scale
  const nearby=[]
  // Last painted wins at a crossing. Never let a nearby stroke outrank a hit.
  for(let i=state.strokes.length-1;i>=0;i--){
    const s=state.strokes[i]
    if(proposalsOnly && s.status!=='proposed') continue
    if(tool==='erase' && (s.status==='raw' || (layer && layer!==layerOf(s)))) continue
    const {path,left,right,top,bottom}=strokeGeometry(s)
    const pad=limit+Math.max(s.weight,4/scale)
    if(x<left-pad || x>right+pad || y<top-pad || y>bottom+pad) continue
    strokeStyle(s,s.entity_id===active || s.entity_id===selection,hover===s && tool!=='erase')
    if(ctx.isPointInStroke(path,x,y)){
      ctx.restore()
      return s
    }
    nearby.push({s,path,width:ctx.lineWidth,dash:ctx.getLineDash()})
  }
  // Expand the same paths and dash pattern, measuring distance from visible ink.
  for(const {s,path,width,dash} of nearby){
    ctx.setLineDash(dash)
    ctx.lineWidth=width+2*limit
    if(!ctx.isPointInStroke(path,x,y)) continue
    let lo=0,hi=limit
    while((hi-lo)*scale>.1){
      const mid=(lo+hi)/2
      ctx.lineWidth=width+2*mid
      if(ctx.isPointInStroke(path,x,y)) hi=mid
      else lo=mid
    }
    if(hi<limit || !best){limit=hi;best=s}
  }
  ctx.restore()
  return best
}

function pressed(key,value){
  for(const btn of document.querySelectorAll('[data-'+key+']')) {
    btn.setAttribute('aria-pressed',btn.dataset[key]===value)
  }
}
function select(next){
  if(tool!==next) selection=null
  hover=active=null
  canvas.style.cursor=next==='modify'?'default':'crosshair'
  requestPaint()
  tool=next
  pressed('tool',tool)
}
let conflictNotice=null, dismissed=null
function notify(message,conflictId=null){
  conflictNotice=conflictId
  $('#message').textContent=message
  $('#notice').hidden=false
  $('#discard').onclick=()=>{
    if(conflictId) dismissed=conflictId
    conflictNotice=null
    $('#notice').hidden=true
  }
}

function adopt(result){
  viewport.update(result)
  result.meshes=result.meshes??state.meshes
  state=result
  $('#formats a[download="scene.glb"]').hidden=!Object.keys(state.entities).length
  $('#undo').disabled=!state.undo
  $('#redo').disabled=!state.redo
  $('#reconcile').hidden=!state.conflict
  const conflictId=state.conflict?.unresolved?state.conflict.stroke_id:null
  if(conflictNotice && conflictNotice!==conflictId){
    $('#notice').hidden=true
    conflictNotice=null
  }
  if(conflictId && conflictId!==dismissed && $('#notice').hidden)
    notify('此角度无法匹配跨度，请在俯视图调整',conflictId)
  if(!state.entities[selection]) selection=null
  hover=active=null
  requestPaint()
}
function refresh(change,context={view,mode,level}){
  if(gesture) cancelGesture()
  document.body.dataset.ready='false'
  try{
    const result=change?store.apply(change,context):store.read(context,state.rev<0)
    if(change?.op==='drag' && result.rev===state.rev) return viewport.restore(state)
    if(['clear','example','import'].includes(change?.op)){
      selection=dismissed=conflictNotice=null
      $('#notice').hidden=true
    }
    adopt(result)
  }catch(error){
    viewport.restore(state)
    if(change?.op==='import') notify('导入失败，请检查草图文件格式')
    else if(!change) throw error
    else notify('操作未完成，请重新选择')
  }finally{
    document.body.dataset.ready='true'
    requestPaint()
  }
}

function dragEdit(g,end){
  return {op:'drag',entity_id:g.entity_id,start:g.from,end,handle:g.handle}
}
function previewDrag(g){
  if(g.rev!==state.rev) return cancelGesture()
  try{
    g.preview=store.apply(dragEdit(g,g.end),g.context,true)
    viewport.update(g.preview,true)
  }catch{
    g.preview=null
    viewport.restore(state)
  }
}

for(const b of document.querySelectorAll('[data-tool]')) b.onclick=()=>select(b.dataset.tool)
for(const b of document.querySelectorAll('[data-view]')) b.onclick=()=>{
  view=b.dataset.view
  pressed('view',view)
  refresh()
}
for(const b of document.querySelectorAll('[data-mode]')) b.onclick=()=>{
  mode=b.dataset.mode
  pressed('mode',mode)
  $('#level').disabled=mode!=='progressive'
  refresh()
}
$('#level').oninput=e=>{
  level=Number(e.target.value)
  e.target.style.setProperty('--position',(level-1)*50+'%')
  refresh()
}
for(const op of ['undo','redo','clear','example','reconcile']){
  $('#'+op).onclick=()=>{
    if(op==='clear') select('cliff')
    refresh({op})
  }
}
$('#import').onclick=()=>$('#file').click()
$('#file').onchange=async e=>{
  const file=e.target.files[0]
  try{
    if(file) refresh({op:'import',sketch_text:await file.text()})
  }catch{
    notify('无法读取文件，请重新选择')
  }finally{
    e.target.value=''
  }
}
for(const link of document.querySelectorAll('#formats a')){
  link.onclick=()=>{
    const blob=link.download.endsWith('.glb')?glb(state.meshes):
      new Blob([JSON.stringify(store.sketch(state.view))],{type:'application/json'})
    const url=URL.createObjectURL(blob)
    link.href=url
    setTimeout(()=>URL.revokeObjectURL(url),30000)
  }
}
function formats(open){
  $('#formats').hidden=!open
  $('#export').setAttribute('aria-expanded',open)
}
document.addEventListener('click',e=>formats($('#export').contains(e.target)&&$('#formats').hidden))
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'){selection=null;formats(false);cancelGesture()}
  if(tool==='modify' && selection && ['Delete','Backspace'].includes(e.key)){
    e.preventDefault()
    cancelGesture()
    refresh({op:'delete',entity_id:selection})
    selection=hover=active=null
  }
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){
    e.preventDefault()
    $(e.shiftKey?'#redo':'#undo').click()
  }
})
viewport.hover3D(id=>{active=id;requestPaint()})
canvas.oncontextmenu=e=>e.preventDefault()
function modifyHit(p){
  for(const key of [selection,active]){
    const pos=grip(key)
    if(pos && Math.hypot(p[0]-pos[0],p[1]-pos[1])*scale<=14)
      return {id:key,handle:'height'}
  }
  const id=hit(p)?.entity_id || viewport.pick(p,state.view)
  if(!id) return {}
  const pos=grip(id)
  const height=pos && (state.view==='side' || Math.hypot(p[0]-pos[0],p[1]-pos[1])*scale<=14)
  return {id,handle:height?'height':undefined}
}

const layerOf=s=>s.status==='human'?'ink':'blue'
function eraseTo(p){
  const [x,y]=gesture.end
  const dx=p[0]-x,dy=p[1]-y
  const count=Math.max(1,Math.ceil(Math.hypot(dx,dy)*scale/3))
  for(let i=1;i<=count;i++){
    const target=hit([x+dx*i/count,y+dy*i/count],false,gesture.layer)
    if(!target) continue
    // A swipe that starts on blue must never remove black ink at a crossing.
    gesture.layer=layerOf(target)
    gesture.erase.add(target.id)
  }
  gesture.end=p
}

canvas.onpointerdown=e=>{
  if(state.rev<0 || gesture || !e.isPrimary) return
  const context={view,mode,level}
  const from=point(e)
  const right=e.button===2
  if(right||['accept','reject'].includes(tool)){
    const target=hit(from,true)
    if(target) refresh({op:right?'reject':tool,stroke_id:target.id})
    return
  }
  if(tool==='modify'){
    if(view!==state.view) return
    const {id,handle}=modifyHit(from)
    selection=active=id||null
    hover=null
    requestPaint()
    if(!id) return
    const stem=handle?(state.handles[id][1]-grip(id)[1])*scale:0
    gesture={from,entity_id:id,handle,stem,moving:true,end:from,context,rev:state.rev}
    canvas.style.cursor=handle||view==='side'?'ns-resize':'grabbing'
  }else if(tool==='erase'){
    gesture={erase:new Set(),end:from,context}
    eraseTo(from)
  }else{
    gesture={from,points:[from],tool,context}
  }
  gesture.pointerId=e.pointerId
  canvas.setPointerCapture(e.pointerId)
  requestPaint()
}
canvas.onpointermove=e=>{
  if(gesture ? e.pointerId!==gesture.pointerId : !e.isPrimary) return
  const p=point(e)
  if(gesture?.erase){
    eraseTo(p)
  }else if(gesture?.moving){
    gesture.end=p
    previewDrag(gesture)
  }else if(gesture){
    const last=gesture.points[gesture.points.length-1]
    if(Math.hypot(last[0]-p[0],last[1]-p[1])>=1.35) gesture.points.push(p)
  }else if(tool==='modify'){
    const {id,handle}=modifyHit(p)
    active=id||null
    hover=null
    canvas.style.cursor=!id?'default':handle||view==='side'?'ns-resize':'grab'
  }else{
    hover=hit(p,['accept','reject'].includes(tool))
    active=tool==='erase'?null:hover?.entity_id
    canvas.style.cursor=hover?'pointer':'crosshair'
  }
  requestPaint()
}
canvas.onpointerup=e=>{
  if(e.pointerId!==gesture?.pointerId) return
  const end=point(e)
  if(gesture.erase){
    eraseTo(end)
    if(gesture.erase.size) refresh({op:'erase',layer:gesture.layer,stroke_ids:[...gesture.erase]},gesture.context)
    cancelGesture()
    return
  }
  const g=gesture
  const {from,points,moving,context,tool}=g
  gesture=null
  const length=Math.hypot(from[0]-end[0],from[1]-end[1])
  if(moving){
    canvas.style.cursor=g.handle||view==='side'?'ns-resize':'grab'
    if(length*scale>=2){
      g.end=end
      if(g.rev===state.rev) refresh(dragEdit(g,end),context)
      else viewport.restore(state)
    }else if(g.preview) viewport.restore(state)
  }else if(length<4 && points.length<4){
    const candidate=hit(end,true)
    if(candidate) refresh({op:'accept',stroke_id:candidate.id})
  }else{
    if(points.length<2 || points[points.length-1].some((n,i)=>n!==end[i])) points.push(end)
    refresh({op:'draw',points,tool},context)
  }
  requestPaint()
}
function cancelGesture(){
  if(gesture?.moving) canvas.style.cursor='default'
  if(gesture?.preview) viewport.restore(state)
  gesture=null
  requestPaint()
}
canvas.onpointercancel=canvas.onlostpointercapture=e=>{
  if(e.pointerId===gesture?.pointerId) cancelGesture()
}
canvas.onpointerleave=e=>{
  if(gesture ? e.pointerId!==gesture.pointerId : !e.isPrimary) return
  hover=active=null
  requestPaint()
}
window.studio={grip,sketch:()=>store.sketch(view),get preview(){return gesture?.preview},get state(){return state},screen:([x,y])=>{
  const r=canvas.getBoundingClientRect()
  return [r.x+offsetX+x*scale,r.y+offsetY+y*scale]
}}
refresh()
