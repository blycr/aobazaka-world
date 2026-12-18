import * as T from 'three'
import {paper} from './render/paper.js'
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js'
import {freeze as bake,releaseBakeCaches} from './render/bake.js'

const mats=new Map()
export function random(seed=1781) {
  return () => (seed=Math.imul(1664525,seed)+1013904223>>>0) / 4294967296
}
export function paint(w,h,fn) {
  const c=document.createElement('canvas')
  c.width=w;c.height=h
  fn(paper(c),w,h)
  const t=new T.CanvasTexture(c)
  t.colorSpace=T.SRGBColorSpace
  t.anisotropy=8
  return t
}
function tile(t) {
  t.wrapS=t.wrapT=T.RepeatWrapping
  return t
}
export function metal(hex,roughness=.36,metalness=.78) {
  const key='m'+hex+'-'+roughness+'-'+metalness
  if(!mats.has(key))mats.set(key,new T.MeshStandardMaterial({color:hex,roughness,metalness}))
  return mats.get(key)
}
export function lamp(hex,intensity=2) {
  const key='l'+hex+'-'+intensity
  if(!mats.has(key))mats.set(key,new T.MeshStandardMaterial({color:hex,emissive:hex,emissiveIntensity:intensity,roughness:.32}))
  return mats.get(key)
}
export function material(value) {
  if(value && value.isMaterial)return value
  return metal(value,.59,.06)
}
export function surface(name,color,roughness,metalness,texture,period,bump=.001,extra={}) {
  const mat=new T.MeshStandardMaterial({color,roughness,metalness,map:tile(texture),bumpMap:texture,bumpScale:bump,...extra})
  mat.name=name
  mat.userData.period=period
  return mat
}
// Periodic noise at multiple scales, with fine sugar grain and occasional pores.
const mineralNS=[8,19,61,127,350]
const mineralWS=[10,11.22,12.44,13.66,14.88]
const mineralX=mineralNS.map(n=>{
  const X=new Int16Array(1024),ix=new Int16Array(1024),k=new Float32Array(1024)
  for(let x=0;x<1024;x++){
    const u=x*n/1024,xi=u|0
    X[x]=xi;ix[x]=xi+1===n?0:xi+1;k[x]=u-xi
  }
  return {X,ix,k}
})
const mineralRows=mineralNS.map(n=>new Float32Array(n))
export function mineral(seed,contrast=1) {
  let s=seed>>>0
  const inv=1/4294967296
  const r=()=>(s=Math.imul(1664525,s)+1013904223>>>0)*inv
  return paint(1024,1024,(c,w,h)=>{
    const scales=mineralNS.map(n=>{
      const a=new Float32Array(n*n)
      for(let i=0;i<a.length;i++)a[i]=r()-.5
      return a
    })
    const [a0,a1,a2,a3,a4]=scales
    const [r0,r1,r2,r3,r4]=mineralRows
    const [x0,x1,x2,x3,x4]=mineralX
    const X0=x0.X,I0=x0.ix,K0=x0.k,X1=x1.X,I1=x1.ix,K1=x1.k,X2=x2.X,I2=x2.ix,K2=x2.k,
      X3=x3.X,I3=x3.ix,K3=x3.k,X4=x4.X,I4=x4.ix,K4=x4.k
    const pix=c.createImageData(w,h)
    const p=pix.data
    let j=0
    for(let y=0;y<h;y++){
      for(let i=0;i<5;i++){
        const n=mineralNS[i],a=scales[i],row=mineralRows[i],wt=mineralWS[i]
        const b=y*n/h,Y=b|0,f=b-Y,omf=(1-f)*wt,fw=f*wt
        const base0=n*Y,base1=n*(Y+1===n?0:Y+1)
        for(let q=0;q<n;q++)row[q]=omf*a[base0+q]+fw*a[base1+q]
      }
      for(let x=0;x<w;x++){
        const k0=K0[x],k1=K1[x],k2=K2[x],k3=K3[x],k4=K4[x]
        const v=(r0[X0[x]]+(r0[I0[x]]-r0[X0[x]])*k0)
          +(r1[X1[x]]+(r1[I1[x]]-r1[X1[x]])*k1)
          +(r2[X2[x]]+(r2[I2[x]]-r2[X2[x]])*k2)
          +(r3[X3[x]]+(r3[I3[x]]-r3[X3[x]])*k3)
          +(r4[X4[x]]+(r4[I4[x]]-r4[X4[x]])*k4)
        s=Math.imul(1664525,s)+1013904223>>>0;const g1=s*inv
        s=Math.imul(1664525,s)+1013904223>>>0;const g2=s*inv
        s=Math.imul(1664525,s)+1013904223>>>0;const g3=s*inv
        const gray=212+(v+(g1-.5)*25+(g2-.5)*15-(g3>.995?43:0))*contrast
        p[j]=gray;p[j+1]=gray-.8;p[j+2]=gray-2;p[j+3]=255
        j+=4
      }
    }
    c.putImageData(pix,0,0)
    let lastStyle=''
    for(let i=0;i<3200;i++){
      const x=r()*w,y=r()*h
      const style=r()>.68?'rgba(255,255,255,.21)':'rgba(42,34,30,.17)'
      if(style!==lastStyle){c.fillStyle=style;lastStyle=style}
      c.beginPath();c.arc(x,y,r()*1.55,0,Math.PI*2);c.fill()
    }
  })
}
const rng=random(871)
const brushed=paint(1024,512,(ctx,w,h)=>{
  const buf=new Uint8Array(w*h)
  buf.fill(231)
  const saD=12,iaD=243,srcD=Math.round(50*saD/255)*255+127
  const saL=69,iaL=186,srcL=255*saL+127
  for(let j=0;j<9200;j++){
    const dark=rng()>.5
    const xStart=rng()*w*1.29-w*.29,y=Math.floor(rng()*h),len=rng()*w*.34
    const xEnd=xStart+len
    if(y<0||y>=h||xEnd<=0||xStart>=w)continue
    const row=y*w
    const x0=xStart<0?0:Math.ceil(xStart)
    const x1=xEnd>w?w:Math.floor(xEnd)
    const sa=dark?saD:saL,srcV=dark?50:255
    if(xStart>0&&x0>xStart&&x0-1<w){
      const a=Math.round((x0-xStart)*sa),idx=row+x0-1
      buf[idx]=(srcV*a+buf[idx]*(255-a)+127)/255|0
    }
    if(dark){
      for(let x=x0;x<x1;x++)buf[row+x]=(srcD+buf[row+x]*iaD)/255|0
    }else{
      for(let x=x0;x<x1;x++)buf[row+x]=(srcL+buf[row+x]*iaL)/255|0
    }
    if(xEnd<w&&xEnd>x1&&x1>=0){
      const a=Math.round((xEnd-x1)*sa),idx=row+x1
      buf[idx]=(srcV*a+buf[idx]*(255-a)+127)/255|0
    }
  }
  const img=ctx.createImageData(w,h),d=img.data
  for(let i=0,k=0;i<buf.length;i++,k+=4){
    const v=buf[i]
    d[k]=d[k+1]=d[k+2]=v;d[k+3]=255
  }
  ctx.putImageData(img,0,0)
})
const ss=surface('No.4 stainless steel','#e9edf0',.305,.8,brushed,[2.1,.85],.000145)
ss.userData.brushed=true
export const M={
  steel:ss,chrome:metal('#e6eaec',.18,.94),iron:metal('#424345',.45,.7),
  black:metal('#262829',.38,.52),rubber:metal('#121418',.77,.025),
  bronze:metal('#b7894a',.36,.83),yellow:metal('#dcaa36',.51,.14),
  glass:new T.MeshPhysicalMaterial({color:0x384751,metalness:.29,roughness:.13,opacity:.78,transparent:true,depthWrite:false,clearcoat:.83,clearcoatRoughness:.12}),
  floor:surface('Concrete platform','#a09f9b',.79,.016,mineral(103,.8),[3.2,3.2],.0035),
  concrete:surface('Board-formed concrete','#625d58',.89,.016,mineral(744,1.42),[2.8,2.8],.0115)
}
M.glass.name='Tinted transit glass'
export function group(parent,x=0,y=0,z=0) {
  const g=new T.Group()
  g.position.set(x,y,z)
  parent.add(g)
  return g
}
export function mesh(parent,geometry,x,y,z,mat) {
  const obj=new T.Mesh(geometry,material(mat))
  obj.position.set(x,y,z)
  obj.castShadow=!obj.material.transparent && !obj.material.emissive?.getHex()
  obj.receiveShadow=true
  parent.add(obj)
  return obj
}
const templates=new Map()
export function box(parent,w,h,d,x,y,z,mat,bevel=0) {
  const key=[w,h,d,bevel].join('_')
  if(!templates.has(key)){
    const geo=bevel>=.007?new RoundedBoxGeometry(w,h,d,bevel>.065?2:1,bevel):new T.BoxGeometry(w,h,d)
    templates.set(key,geo)
  }
  return mesh(parent,templates.get(key),x,y,z,mat)
}
export function cyl(parent,r,h,x,y,z,mat,n=16) {
  const key='c'+[r,h,n].join('_')
  if(!templates.has(key))templates.set(key,new T.CylinderGeometry(r,r,h,n))
  return mesh(parent,templates.get(key),x,y,z,mat)
}
export function rod(p,a,b,r,mat,n=10) {
  const start=new T.Vector3(...a), end=new T.Vector3(...b)
  const delta=end.sub(start),length=delta.length()
  const obj=cyl(p,r,length,...start.addScaledVector(delta,.5),mat,n)
  obj.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),delta.normalize())
  return obj
}
export function cable(p,points,r,mat,steps=20) {
  const path=new T.CatmullRomCurve3(points.map(v=>new T.Vector3(...v)))
  return mesh(p,new T.TubeGeometry(path,steps,r,8),0,0,0,mat)
}
const decals=new Map()
export function panel(p,w,h,x,y,z,t,ry=0,rx=0,emission=0) {
  const key=t.uuid+'-'+emission
  if(!decals.has(key))decals.set(key,new T.MeshStandardMaterial({
    map:t,roughness:.46,metalness:.045,alphaTest:.38,userData:{decal:true},
    emissive:emission?0xffffff:0, emissiveMap:emission?t:null,emissiveIntensity:emission
  }))
  const m=mesh(p,new T.PlaneGeometry(w,h),x,y,z,decals.get(key))
  m.rotation.set(rx,ry,0,'YXZ')
  m.castShadow=false
  return m
}
export const halo=paint(128,128,c=>{
  const g=c.createRadialGradient(64,64,0,64,64,64)
  for(const [r,a] of [[0,1],[.062,.84],[.18,.38],[.39,.1],[.71,.02],[1,0]])g.addColorStop(r,'rgba(255,255,255,'+a+')')
  c.fillStyle=g;c.fillRect(0,0,128,128)
})
export function glow(p,x,y,z,diameter,hex,opacity) {
  const sprite=new T.Sprite(new T.SpriteMaterial({map:halo,transparent:true,color:hex,opacity,depthWrite:false,blending:T.AdditiveBlending,toneMapped:false}))
  sprite.position.set(x,y,z);sprite.scale.set(diameter,diameter,1)
  sprite.renderOrder=5;sprite.userData.staticMatrix=true;p.add(sprite)
  return sprite
}
export function freeze(root,dynamic=false){
  templates.clear()
  return bake(root,dynamic)
}
export function releaseKitCaches(){
  templates.clear()
  mats.clear()
  decals.clear()
  releaseBakeCaches()
}
export const HALF=Math.PI*.5
export function tileMap(t){ return tile(t) }
