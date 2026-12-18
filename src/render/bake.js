import * as T from 'three'
import {localBins,withDistant} from './detail.js'
import {compact} from './indexed.js'

// One allocation per material, with the original indices retained. The source
// dioramas expanded every instance to triangle soup before batching. Here a
// station tread, a roof tile or a bottle keeps its compact vertex buffer.
const paint=new T.MeshStandardMaterial({vertexColors:true,metalness:.025})
const steel=new T.MeshStandardMaterial({vertexColors:true,metalness:.64})
const doubleSided=new Map()
const emissives=new Map()
const foliage=new WeakMap()
const normal=new T.Matrix3()
const EMPTY_I16=new Int16Array(0),EMPTY_U16=new Uint16Array(0),EMPTY_F32=new Float32Array(0)
const noop=()=>{}
export function releaseAfterUpload(){
  this.array=this.array instanceof Int16Array?EMPTY_I16:this.array instanceof Uint16Array?EMPTY_U16:EMPTY_F32
  this.onUploadCallback=noop
}
function isIdentity(m){
  const e=m.elements
  return e[0]===1&&e[5]===1&&e[10]===1&&e[15]===1
    &&e[1]===0&&e[2]===0&&e[3]===0&&e[4]===0&&e[6]===0&&e[7]===0
    &&e[8]===0&&e[9]===0&&e[11]===0&&e[12]===0&&e[13]===0&&e[14]===0
}
export function releaseBakeCaches(){
  emissives.clear()
  doubleSided.clear()
}
export function freeze(root,dynamic=false){
  root.updateWorldMatrix(true,true)
  const ident=isIdentity(root.matrixWorld)
  const inv=ident?null:root.matrixWorld.clone().invert()
  const buckets=new Map(),keep=[]
  let parts=0,triangles=0
  root.traverse(obj=>{
    if(obj===root||obj.isGroup)return
    const matrix=ident?obj.matrixWorld:new T.Matrix4().multiplyMatrices(inv,obj.matrixWorld)
    if(obj.userData.keep||obj.isInstancedMesh||(!obj.isMesh&&!obj.isLineSegments)||Array.isArray(obj.material)){
      if(!obj.isLight)keep.push([obj,matrix])
      return
    }
    let m=obj.material
    const geometry=obj.geometry
    if(!m.map&&!m.transparent&&!m.vertexColors&&(m.side===0||m.side===2)&&(m.isMeshStandardMaterial||m.isMeshLambertMaterial)){
      const hex=m.emissive.getHex()
      if(!hex){
        if(m.side===0)m=m.metalness>.38?steel:paint
        else{
          const k=m.metalness||0
          let shared=doubleSided.get(k)
          if(!shared){
            shared=new T.MeshStandardMaterial({vertexColors:true,metalness:k,side:T.DoubleSide})
            doubleSided.set(k,shared)
          }
          m=shared
        }
      }else if(!m.emissiveMap&&!m.polygonOffset&&!m.userData.decal&&!m.userData.cloth&&!m.userData.paving&&m.emissive.equals(m.color)){
        const warm=Boolean(m.userData.night||m.isMeshLambertMaterial||m.userData.practical)
        const key=m.emissiveIntensity+'|'+(m.metalness||0)+'|'+m.side+'|'+(warm?1:0)+'|'+(m.alphaTest||0)
        let shared=emissives.get(key)
        if(!shared){
          shared=new T.MeshStandardMaterial({
            color:0xffffff,emissive:0xffffff,emissiveIntensity:m.emissiveIntensity,
            metalness:m.metalness||0,roughness:m.roughness??.5,side:m.side,
            alphaTest:m.alphaTest||0,vertexColors:true
          })
          if(warm)shared.userData.night=true
          emissives.set(key,shared)
        }
        m=shared
      }
    }
    if(obj.userData.paving)m=obj.userData.paving
    if(m.userData.leaf){
      if(!foliage.has(m.map)){
        const shared=m.clone()
        shared.color.set(0xffffff);shared.vertexColors=true
        foliage.set(m.map,shared)
      }
      m=foliage.get(m.map)
    }
    let bin=buckets.get(m)
    if(!bin){
      bin={points:0,indices:0,items:[],lines:obj.isLineSegments,order:obj.renderOrder}
      buckets.set(m,bin)
    }
    const count=geometry.index?.count??geometry.attributes.position.count
    bin.points+=geometry.attributes.position.count
    bin.indices+=count
    bin.items.push([obj,matrix])
    parts++
    if(!obj.isLineSegments)triangles+=count/3
  })
  if(root.clear!==T.Object3D.prototype.clear)root.clear()
  else{
    for(let i=0,c=root.children;i<c.length;i++)c[i].parent=null
    root.children.length=0
  }
  for(const [mat,batch] of buckets)for(const bin of localBins(batch,mat)){
    const {points,indices,items,lines,order}=bin
    if(!points)continue
    const g=new T.BufferGeometry()
    const posArr=new Float32Array(points*3)
    g.setAttribute('position',new T.BufferAttribute(posArr,3))
    const normArr=!lines&&!mat.isMeshBasicMaterial?new Int16Array(points*3):null
    if(normArr)g.setAttribute('normal',new T.BufferAttribute(normArr,3,true))
    const uvArr=mat.map||(mat.isShaderMaterial&&!mat.userData.paver)?new Float32Array(points*2):null
    if(uvArr)g.setAttribute('uv',new T.BufferAttribute(uvArr,2))
    const colorArr=mat.vertexColors?new Uint16Array(points*3):null
    if(colorArr)g.setAttribute('color',new T.BufferAttribute(colorArr,3,true))
    const index=points<65536?new Uint16Array(indices):new Uint32Array(indices)
    const period=mat.userData.period
    const invP0=period?1/period[0]:0,invP1=period?1/period[1]:0
    const lod=items.length>32&&!mat.transparent&&!lines
    if(lod){
      for(const entry of items){
        const [src,xf]=entry
        const shape=src.geometry
        if(!shape.boundingSphere)shape.computeBoundingSphere()
        const radius=shape.boundingSphere.radius*xf.getMaxScaleOnAxis()
        entry.push(radius<.062?3:radius<.135?2:radius<.235?1:0)
      }
      items.sort((a,b)=>a[2]-b[2])
    }
    const ranges=[0,0,0,0]
    let offset=0,cursor=0
    for(const [obj,matrix,tier] of items){
      const src=obj.geometry
      const {position:P,uv:U,color:C}=src.attributes
      const vCount=P.count
      if(normArr&&!src.attributes.normal)src.computeVertexNormals()
      const N=src.attributes.normal
      const e=matrix.elements
      const m0=e[0],m1=e[1],m2=e[2],m3=e[3],m4=e[4],m5=e[5],m6=e[6],m7=e[7],
        m8=e[8],m9=e[9],m10=e[10],m11=e[11],m12=e[12],m13=e[13],m14=e[14],m15=e[15]
      const affine=m3===0&&m7===0&&m11===0&&m15===1
      let n0=0,n1=0,n2=0,n3=0,n4=0,n5=0,n6=0,n7=0,n8=0
      if(normArr){
        normal.getNormalMatrix(matrix)
        const ne=normal.elements
        n0=ne[0];n1=ne[1];n2=ne[2];n3=ne[3];n4=ne[4];n5=ne[5];n6=ne[6];n7=ne[7];n8=ne[8]
      }
      const pFast=!P.isInterleavedBufferAttribute,pa=pFast?P.array:null
      const nFast=normArr&&!N.isInterleavedBufferAttribute,na=nFast?N.array:null
      const uFast=uvArr&&!period&&U&&!U.isInterleavedBufferAttribute,ua=uFast?U.array:null
      let cr=0,cg=0,cb=0
      const hasC=Boolean(colorArr&&C),cFast=hasC&&!C.isInterleavedBufferAttribute,ca=cFast?C.array:null
      const cU16=cFast&&C.normalized&&ca instanceof Uint16Array
      const cU8=cFast&&C.normalized&&ca instanceof Uint8Array
      if(colorArr&&!C){
        const rgb=obj.material.color
        cr=Math.round((rgb.r<0?0:rgb.r>1?1:rgb.r)*65535)
        cg=Math.round((rgb.g<0?0:rgb.g>1?1:rgb.g)*65535)
        cb=Math.round((rgb.b<0?0:rgb.b>1?1:rgb.b)*65535)
      }
      for(let j=0;j<vCount;j++){
        const k=offset+j,k3=k*3,j3=j*3
        const px=pFast?pa[j3]:P.getX(j),py=pFast?pa[j3+1]:P.getY(j),pz=pFast?pa[j3+2]:P.getZ(j)
        let x,y,z
        if(affine){
          x=m0*px+m4*py+m8*pz+m12
          y=m1*px+m5*py+m9*pz+m13
          z=m2*px+m6*py+m10*pz+m14
        }else{
          const w=1/(m3*px+m7*py+m11*pz+m15)
          x=(m0*px+m4*py+m8*pz+m12)*w
          y=(m1*px+m5*py+m9*pz+m13)*w
          z=(m2*px+m6*py+m10*pz+m14)*w
        }
        posArr[k3]=x;posArr[k3+1]=y;posArr[k3+2]=z
        let sx=x,sy=y,sz=z
        if(normArr){
          const qx=nFast?na[j3]:N.getX(j),qy=nFast?na[j3+1]:N.getY(j),qz=nFast?na[j3+2]:N.getZ(j)
          sx=n0*qx+n3*qy+n6*qz;sy=n1*qx+n4*qy+n7*qz;sz=n2*qx+n5*qy+n8*qz
          const len=Math.hypot(sx,sy,sz)
          if(len>0){
            const invL=1/len
            sx*=invL;sy*=invL;sz*=invL
          }
          normArr[k3]=Math.round((sx<-1?-1:sx>1?1:sx)*32767)
          normArr[k3+1]=Math.round((sy<-1?-1:sy>1?1:sy)*32767)
          normArr[k3+2]=Math.round((sz<-1?-1:sz>1?1:sz)*32767)
        }
        if(uvArr){
          const k2=k*2
          if(period){
            const a=sx<0?-sx:sx,b=sy<0?-sy:sy,c=sz<0?-sz:sz
            uvArr[k2]=(a>c&&a>b?z:x)*invP0
            uvArr[k2+1]=(b>c&&b>a?z:y)*invP1
          }else if(U){
            if(uFast){uvArr[k2]=ua[j*2];uvArr[k2+1]=ua[j*2+1]}
            else{uvArr[k2]=U.getX(j);uvArr[k2+1]=U.getY(j)}
          }
        }
        if(colorArr){
          if(!hasC){
            colorArr[k3]=cr;colorArr[k3+1]=cg;colorArr[k3+2]=cb
          }else if(cU16){
            colorArr[k3]=ca[j3];colorArr[k3+1]=ca[j3+1];colorArr[k3+2]=ca[j3+2]
          }else if(cU8){
            colorArr[k3]=ca[j3]*257;colorArr[k3+1]=ca[j3+1]*257;colorArr[k3+2]=ca[j3+2]*257
          }else{
            const r=cFast?ca[j3]:C.getX(j),gr=cFast?ca[j3+1]:C.getY(j),bl=cFast?ca[j3+2]:C.getZ(j)
            colorArr[k3]=Math.round((r<0?0:r>1?1:r)*65535)
            colorArr[k3+1]=Math.round((gr<0?0:gr>1?1:gr)*65535)
            colorArr[k3+2]=Math.round((bl<0?0:bl>1?1:bl)*65535)
          }
        }
      }
      const id=src.index?.array,n=id?.length??vCount,flip=!lines&&matrix.determinant()<0
      if(!flip){
        if(id)for(let j=0;j<n;j++)index[cursor++]=offset+id[j]
        else for(let j=0;j<n;j++)index[cursor++]=offset+j
      }else if(id){
        for(let j=0;j<n;j+=3){
          index[cursor++]=offset+id[j+1]
          index[cursor++]=offset+id[j]
          index[cursor++]=offset+id[j+2]
        }
      }else{
        for(let j=0;j<n;j+=3){
          index[cursor++]=offset+j+1
          index[cursor++]=offset+j
          index[cursor++]=offset+j+2
        }
      }
      offset+=vCount
      if(lod)for(let k=tier;k<4;k++)ranges[k]=cursor
    }
    if(lod&&ranges[0]<ranges[3])g.userData.ranges=ranges
    const indexed=lod?withDistant(g,items,index):index
    g.setIndex(new T.BufferAttribute(compact(g,indexed,indices),1))
    g.computeBoundingBox()
    g.computeBoundingSphere()
    if(!Number.isFinite(g.boundingSphere.radius))throw Error('Non-finite geometry in '+root.name)
    const keepForAtlas=Boolean(mat.map?.isCanvasTexture&&!mat.transparent&&!mat.userData.cloth
      &&mat.map.wrapS===T.ClampToEdgeWrapping&&mat.map.wrapT===T.ClampToEdgeWrapping)
    if(!keepForAtlas){
      if(g.attributes.normal)g.attributes.normal.onUpload(releaseAfterUpload)
      if(g.attributes.uv)g.attributes.uv.onUpload(releaseAfterUpload)
      if(g.attributes.color)g.attributes.color.onUpload(releaseAfterUpload)
    }
    const item=lines?new T.LineSegments(g,mat):new T.Mesh(g,mat)
    item.renderOrder=order
    item.name=mat.name||root.name
    item.matrixAutoUpdate=false
    item.userData.staticMatrix=true
    root.add(item)
  }
  for(const [obj,matrix] of keep){
    obj.parent=null
    matrix.decompose(obj.position,obj.quaternion,obj.scale)
    root.add(obj)
  }
  if(!dynamic)root.userData.staticMatrix=true
  return {parts,triangles}
}
