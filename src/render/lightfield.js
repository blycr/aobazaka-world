import * as T from 'three'

// Bake small practical lights into a metrically sampled irradiance field.
// One filtered fetch shades wet ground, vehicles and architecture alike.
// Store emissive signs as meshes separately so lettering stays crisp.
export class LightField {
  constructor(){
    this.sources=[]
    this.lamp=(x,y,z,color,intensity=1,radius=5,vertical=1)=>{
      this.sources.push({x,y,z,color:new T.Color(color),intensity,radius,vertical})
    }
  }
  bake(){
    const nx=704,ny=32,nz=288
    const data=new Uint8Array(nx*ny*nz*4)
    const map=new T.Data3DTexture(data,nx,ny,nz)
    map.minFilter=map.magFilter=T.LinearFilter
    map.unpackAlignment=1
    for(const {x,y,z,color,intensity,radius,vertical} of this.sources){
      const scale=intensity*63
      const r0=color.r*scale,r1=color.g*scale,r2=color.b*scale
      const cx=(x+80)*2-.5,cy=(y+1)*2-.5,cz=(z+76)*2-.5
      const r=radius*2,invR2=1/(r*r),invM=1/vertical
      const k0=Math.max(0,Math.floor(cz-r)),k1=Math.min(nz-1,cz+r)
      const j0=Math.max(0,Math.floor(cy-r*vertical)),j1=Math.min(ny-1,cy+r*vertical)
      const i0=Math.max(0,Math.floor(cx-r)),i1=Math.min(nx-1,cx+r)
      for(let k=k0;k<=k1;k++){
        const dz=(k-cz)*(k-cz),kBase=ny*k
        for(let j=j0;j<=j1;j++){
          const dy=(j-cy)*invM
          const d2=dz+dy*dy
          let off=(i0+nx*(j+kBase))*4
          for(let i=i0;i<=i1;i++,off+=4){
            const dx=i-cx
            const d=(d2+dx*dx)*invR2
            if(d>=1)continue
            const q=1-d,gain=q*q/(1+8*d)
            const v0=data[off]+Math.round(r0*gain)
            const v1=data[off+1]+Math.round(r1*gain)
            const v2=data[off+2]+Math.round(r2*gain)
            data[off]=v0>255?255:v0
            data[off+1]=v1>255?255:v1
            data[off+2]=v2>255?255:v2
          }
        }
      }
    }
    map.needsUpdate=true
    map.onUpdate=()=>{map.image.data=null;map.onUpdate=null}
    return map
  }
}

// Orthographic visibility maps keep the sun and skylight out of covered
// spaces. The overhead pass doubles as the height limit for each raindrop.
export function visibility(renderer,root,covers){
  const maps=[]
  const scene=new T.Scene()
  const depth=new T.MeshDepthMaterial({side:T.DoubleSide})
  scene.overrideMaterial=depth
  root.updateMatrixWorld(true)
  root.traverse(o=>{
    if(!o.isMesh||o.material.transparent||o.material.alphaTest>.01||o.material.isShaderMaterial||o.userData.noShadow||o.layers.mask!==1)return
    if(o.material.isMeshBasicMaterial)return
    const geo=o.geometry
    if(!geo.boundingSphere)geo.computeBoundingSphere()
    if(geo.boundingSphere.radius<.24)return
    const clone=new T.Mesh(geo,depth)
    clone.matrixAutoUpdate=false;clone.matrix.copy(o.matrixWorld)
    scene.add(clone)
  })
  function draw(name,x,y,z,w,h,width,height){
    const cam=new T.OrthographicCamera(-w/2,w/2,h/2,-h/2,.3,426)
    cam.position.set(x+94,y,z-3.5);cam.up.set(0,0,-1);cam.lookAt(94,0,-3.5)
    cam.updateMatrixWorld()
    const rt=new T.WebGLRenderTarget(width,height,{format:T.RedFormat,depthTexture:new T.DepthTexture(width,height,T.UnsignedIntType),minFilter:T.NearestFilter,magFilter:T.NearestFilter})
    renderer.setRenderTarget(rt);renderer.render(scene,cam)
    renderer.setRenderTarget(null)
    maps.push(rt)
    return {[name+'Map']:{value:rt.depthTexture},[name+'Project']:{value:new T.Matrix4().multiplyMatrices(cam.projectionMatrix,cam.matrixWorldInverse)}}
  }
  const limit=renderer.capabilities.maxTextureSize
  const high=limit>=5632&&!matchMedia('(pointer:coarse)').matches
  const w=Math.min(limit,high?5632:4096),h=Math.min(limit,high?3840:2688)
  const sun=draw('shadow',-92,145,83,342,236,w,h)
  // Waterproof transparent glass canopies while allowing sun through.
  const roofPlane=new T.PlaneGeometry()
  for(const c of covers){
    if(c.roof<.25||c.kind==='open')continue
    const sheet=new T.Mesh(roofPlane,depth)
    sheet.position.set(c.x,c.roof-.04,c.z);sheet.rotation.x=-Math.PI*.5
    sheet.scale.set(c.w,c.d,1)
    scene.add(sheet)
  }
  const uni={...sun,...draw('roof',0,170,0,374,180,Math.min(4096,limit),Math.min(2048,limit)),
    shadowPixel:{value:new T.Vector2(1/w,1/h)}}
  scene.clear();depth.dispose();roofPlane.dispose()
  return {uni,maps}
}
