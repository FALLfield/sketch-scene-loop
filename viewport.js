import * as THREE from './vendor/three.js'
import { OrbitControls } from './vendor/OrbitControls.js'

const canvas = document.querySelector('#viewport')
const sync = document.querySelector('#sync')
const renderer = new THREE.WebGLRenderer({canvas, antialias:true, preserveDrawingBuffer:true})
renderer.shadowMap.enabled = true
renderer.shadowMap.type = THREE.PCFSoftShadowMap
const scene = new THREE.Scene()
scene.background = new THREE.Color(0xede9e0)
scene.add(new THREE.HemisphereLight(0xfffdfa, 0xc1c6d7, 1.77))
const sun = new THREE.DirectionalLight(0xfff7f0, 2.27)
sun.position.set(-11,22,9)
sun.castShadow = true
sun.shadow.mapSize.set(2048,2048)
sun.shadow.normalBias = .027
sun.shadow.bias = -.00022
Object.assign(sun.shadow.camera,{left:-15,right:15,top:15,bottom:-15,near:.5,far:55})
scene.add(sun)
const fill = new THREE.DirectionalLight(0xfff7f0,.75)
fill.position.set(10,12,-16)
scene.add(fill)
const floor = new THREE.Mesh(new THREE.PlaneGeometry(120,120), new THREE.ShadowMaterial({opacity:.11,depthWrite:false}))
floor.rotation.x = -Math.PI/2
floor.receiveShadow = true
scene.add(floor)

const target = new THREE.Vector3(0,2.65,0)
let camera, controls, selected, view = 'top', synced=false
const objects = new Map()
const ray = new THREE.Raycaster()
let frame = 0, lost = false
function render() {
  if (frame || lost) return
  frame=requestAnimationFrame(()=>{
    frame=0
    renderer.render(scene,camera)
  })
}
function orient() {
  const aspect=canvas.clientWidth/canvas.clientHeight
  controls?.dispose()
  if (!synced || view==='persp') {
    const angle=2*Math.atan(Math.max(.35,.328/aspect))*180/Math.PI
    camera=new THREE.PerspectiveCamera(angle,aspect,.1,180)
    camera.position.set(...(synced?[10,17,30]:[10.8,19.6,28.8]))
  } else {
    const w=Math.max(12.5,10*aspect)
    camera=new THREE.OrthographicCamera(-w,w,w/aspect,-w/aspect,.1,180)
    camera.position.set(...(view==='top'?[0,45,0]:[0,5.25,45]))
    if (view==='top') camera.up.set(0,0,-1)
  }
  controls=new OrbitControls(camera,canvas)
  controls.target.copy(!synced||view==='persp'?(synced?target:new THREE.Vector3(.85,2.0,0)):new THREE.Vector3(0,view==='side'?5.25:0,0))
  controls.minDistance=4
  controls.maxDistance=90
  controls.minZoom=.4
  controls.maxZoom=10
  controls.maxPolarAngle=Math.PI*.56
  controls.update()
  controls.addEventListener('change', render)
  controls.addEventListener('start',()=>{
    if(synced) {
      synced=false
      sync.setAttribute('aria-pressed',false)
    }
  })
  render()
}
let width, height
function resize() {
  if(lost || !canvas.clientWidth || !canvas.clientHeight) return
  const changed=width!==canvas.clientWidth || height!==canvas.clientHeight
  width=canvas.clientWidth
  height=canvas.clientHeight
  renderer.setDrawingBufferSize(width,height,Math.min(2,Math.max(1.5,devicePixelRatio)))
  if(changed) orient()
  else render()
}
new ResizeObserver(resize).observe(canvas)
canvas.addEventListener('webglcontextlost',e=>{
  e.preventDefault()
  lost=true
  cancelAnimationFrame(frame)
  frame=0
})
// Three registers its resource restoration first. Repaint even when the
// layout stayed fixed and ResizeObserver has nothing to report.
canvas.addEventListener('webglcontextrestored',()=>{
  lost=false
  resize()
})
sync.onclick=()=>{
  synced=!synced
  sync.setAttribute('aria-pressed',synced)
  orient()
}
resize()

const shadowMap=document.createElement('canvas')
shadowMap.width=shadowMap.height=96
const ctx=shadowMap.getContext('2d')
const gradient=ctx.createRadialGradient(48,48,0,48,48,48)
gradient.addColorStop(0,'#31281acc')
gradient.addColorStop(.57,'#31281a66')
gradient.addColorStop(1,'#31281a00')
ctx.fillStyle=gradient
ctx.fillRect(0,0,96,96)
const texture=new THREE.CanvasTexture(shadowMap)
function contact(group,x,y,z,w,d,opacity) {
  const mat=new THREE.MeshBasicMaterial({map:texture,transparent:true,opacity,depthWrite:false})
  const shadow=new THREE.Mesh(new THREE.PlaneGeometry(w,d),mat)
  shadow.rotation.x=-Math.PI/2
  shadow.position.set(x,y,z)
  shadow.raycast=()=>{}
  group.add(shadow)
}

function model(parts,entity) {
  const group=new THREE.Group()
  for(const p of parts){
    const g=new THREE.BufferGeometry()
    g.setAttribute('position',new THREE.Float32BufferAttribute(p.vertices,3))
    g.setIndex(p.faces)
    const geom=g.toNonIndexed()
    g.dispose()
    geom.computeVertexNormals()
    const normals=geom.attributes.normal
    const colors=[]
    for(let i=0;i<normals.count;i++) {
      const t=normals.getX(i)*41+normals.getZ(i)*63+normals.getY(i)*22
      const c=new THREE.Color(p.color)
      const variation=entity.kind==='cliff'?.085:.035
      c.multiplyScalar(.93+variation*Math.sin(t))
      if (p.key==='turf' && normals.getY(i)<.8) c.multiplyScalar(.72)
      colors.push(c.r,c.g,c.b)
    }
    geom.setAttribute('color',new THREE.Float32BufferAttribute(colors,3))
    const m=new THREE.Mesh(geom,new THREE.MeshStandardMaterial({vertexColors:true,roughness:1,flatShading:true}))
    m.castShadow=m.receiveShadow=true
    m.userData.id=entity.id
    group.add(m)
    if (p.key.endsWith('.0') || p.key==='block0' || p.key.startsWith('rock')){
      geom.computeBoundingBox()
      const size=geom.boundingBox.getSize(new THREE.Vector3())
      const mid=geom.boundingBox.getCenter(new THREE.Vector3())
      contact(group,mid.x,entity.kind==='cliff'?entity.height+.01:entity.base+.012,mid.z,size.x*2.5,size.z*2.5,.55)
    }
  }
  if (entity.kind==='cliff'){
    const box=new THREE.Box3().setFromObject(group)
    const size=box.getSize(new THREE.Vector3())
    const mid=box.getCenter(new THREE.Vector3())
    contact(group,mid.x,-1.64,mid.z,size.x*1.57,size.z*1.54,.26)
  }
  return group
}

// Dirty IDs are relative to the committed document, not the last preview.
// A reversal or a clamp can omit meshes altogether.
let previewIds=[], committedMeshes
export function restore(state){
  if(previewIds.length) update({...state,dirty_ids:[]})
}
export function update(state,preview=false){
  if(view!==state.view){
    view=state.view
    if(synced) orient()
  }
  const incoming=state.meshes?state.dirty_ids:[]
  const dirty=new Set([...previewIds,...incoming])
  previewIds=preview?incoming:[]
  if(!preview && state.meshes) committedMeshes=state.meshes
  const meshes=state.meshes??committedMeshes
  if(!meshes || (!state.meshes && !dirty.size)) return
  // The open ground is Y=0. Only fully elevated scenes cast onto the lower
  // cliff floor. The transparent receiver must never clip cliff bases.
  const grounded=Object.values(state.entities).some(e=>
    e.kind==='path'?e.ends.length===0 || e.ends.includes(''):e.kind!=='cliff' && !e.parent)
  floor.position.y=grounded?0:-1.665
  for(const [id,group] of objects){
    if(!meshes[id] || dirty.has(id)){
      scene.remove(group)
      for (const child of group.children){
        child.geometry.dispose()
        child.material.dispose()
      }
      objects.delete(id)
    }
  }
  for(const [id,parts] of Object.entries(meshes)){
    if(objects.has(id)) continue
    const group=model(parts,state.entities[id])
    scene.add(group)
    objects.set(id,group)
  }
  highlight(null)
  render()
}

export function highlight(id){
  if(selected===id) return
  for (const [key,group] of objects) {
    for(const m of group.children) {
      if(m.material.emissive) m.material.emissive.setHex(key===id?0x703010:0)
    }
  }
  selected=id
  render()
}

export function hover3D(callback) {
  canvas.onpointermove=e=>{
    if(e.buttons) {callback(null); return}
    const r=canvas.getBoundingClientRect()
    ray.setFromCamera(new THREE.Vector2(2*(e.clientX-r.x)/r.width-1,1-2*(e.clientY-r.y)/r.height),camera)
    callback(ray.intersectObjects([...objects.values()],true)[0]?.object.userData.id)
  }
  canvas.onpointerleave=()=>callback(null)
}

// Pick inside a paper silhouette independently of the orbit camera.
const paperCamera=new THREE.PerspectiveCamera(2*Math.atan(400/1190)*180/Math.PI,1.25,.1,180)
paperCamera.position.set(10,17,30)
paperCamera.lookAt(target)
paperCamera.updateMatrixWorld()
export function pick([x,y],sheet) {
  if(sheet==='persp') ray.setFromCamera(new THREE.Vector2(x/500-1,1-y/400),paperCamera)
  else if(sheet==='top') ray.set(new THREE.Vector3((x-500)/40,50,(y-400)/40),new THREE.Vector3(0,-1,0))
  else ray.set(new THREE.Vector3((x-500)/40,(610-y)/40,50),new THREE.Vector3(0,0,-1))
  return ray.intersectObjects([...objects.values()],true)[0]?.object.userData.id
}
