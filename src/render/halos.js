import * as T from 'three'
import {halo} from '../kit.js'

const haloVS=`
attribute vec3 aPos;
attribute vec2 aScale;
attribute vec4 aColor;
attribute vec2 aLimit;
uniform float streetLamps, isMain;
varying vec2 vUv;
varying vec4 vCol;
varying float vFogDepth;
void main(){
  vUv=uv;
  float d=distance(cameraPosition,aPos);
  float lim=isMain>.5?aLimit.x:aLimit.y;
  if(d>=lim){
    gl_Position=vec4(2.,2.,2.,1.);
    vCol=vec4(0.);
    vFogDepth=0.;
    return;
  }
  vec4 mv=viewMatrix*vec4(aPos,1.);
  mv.xy+=position.xy*aScale;
  vFogDepth=-mv.z;
  gl_Position=projectionMatrix*mv;
  vCol=vec4(aColor.rgb,aColor.a*(.09+.91*streetLamps));
}
`
const haloFS=`
uniform sampler2D map;
uniform vec3 fogColor;
uniform float fogDensity;
varying vec2 vUv;
varying vec4 vCol;
varying float vFogDepth;
void main(){
  vec4 tex=texture2D(map,vUv);
  vec3 col=vCol.rgb*tex.rgb;
  float fogFactor=1.-exp(-fogDensity*fogDensity*vFogDepth*vFogDepth);
  col=mix(col,fogColor,fogFactor);
  gl_FragColor=vec4(col,vCol.a*tex.a);
}
`

// Collapse static world-space glow sprites into a single GPU instanced
// billboard draw call. Keeps animated, ranged (<48 m), and moving-parent
// sprites untouched so every visibility and reflection rule stays exact.
export function batchHalos(ctx,ranges){
  const {root,uni,noMirror}=ctx
  const shortRanged=new Set()
  for(const r of ranges)if(r.far<48)shortRanged.add(r.node)
  root.updateMatrixWorld(true)
  const list=[]
  const walk=(node,ancStatic)=>{
    if(shortRanged.has(node))return
    const selfStatic=node===root||Boolean(node.userData.staticMatrix)
    const isStatic=ancStatic&&selfStatic
    if(node.isSprite){
      if(isStatic&&!node.userData.animated&&node.material?.map===halo&&node.material.blending===T.AdditiveBlending){
        list.push(node)
      }
      return
    }
    for(let i=0,c=node.children;i<c.length;i++)walk(c[i],isStatic)
  }
  walk(root,true)
  if(list.length<2)return 0
  const n=list.length
  const pos=new Float32Array(n*3)
  const scale=new Float32Array(n*2)
  const color=new Float32Array(n*4)
  const limit=new Float32Array(n*2)
  for(let i=0;i<n;i++){
    const o=list[i],e=o.matrixWorld.elements,m=o.material
    const x=e[12],y=e[13],z=e[14]
    const sx=Math.hypot(e[0],e[1],e[2]),sy=Math.hypot(e[4],e[5],e[6])
    pos[i*3]=x;pos[i*3+1]=y;pos[i*3+2]=z
    scale[i*2]=sx;scale[i*2+1]=sy
    color[i*4]=m.color.r;color[i*4+1]=m.color.g;color[i*4+2]=m.color.b;color[i*4+3]=m.opacity
    const size=Math.hypot(sx,sy)
    const noRefl=o.userData.belowRoad||(y+sy*.5)<.05||noMirror.has(o)
    limit[i*2]=48
    limit[i*2+1]=noRefl?0:Math.min(36,size*11+6)
    o.removeFromParent()
    m.dispose()
  }
  const quad=new T.PlaneGeometry(1,1)
  const geo=new T.InstancedBufferGeometry()
  geo.index=quad.index
  geo.attributes.position=quad.attributes.position
  geo.attributes.uv=quad.attributes.uv
  geo.setAttribute('aPos',new T.InstancedBufferAttribute(pos,3))
  geo.setAttribute('aScale',new T.InstancedBufferAttribute(scale,2))
  geo.setAttribute('aColor',new T.InstancedBufferAttribute(color,4))
  geo.setAttribute('aLimit',new T.InstancedBufferAttribute(limit,2))
  geo.instanceCount=n
  const mat=new T.ShaderMaterial({
    uniforms:{map:{value:halo},streetLamps:uni.streetLamps,isMain:{value:1},fogColor:uni.fogTint,fogDensity:uni.fogDensity},
    vertexShader:haloVS,fragmentShader:haloFS,
    transparent:true,depthWrite:false,blending:T.AdditiveBlending,toneMapped:false
  })
  const mesh=new T.Mesh(geo,mat)
  mesh.name='街灯・光暈群'
  mesh.renderOrder=5
  mesh.frustumCulled=false
  mesh.layers.enable(0);mesh.layers.enable(1);mesh.layers.enable(2)
  mesh.userData.skipSight=true
  mesh.userData.noShadow=true
  mesh.userData.staticMatrix=true
  mesh.matrixAutoUpdate=false
  mesh.onBeforeRender=(_r,_s,eye)=>{mat.uniforms.isMain.value=eye.layers.isEnabled(1)||eye.layers.isEnabled(2)?1:0}
  root.add(mesh)
  return n
}
