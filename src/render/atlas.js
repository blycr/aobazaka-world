import * as T from 'three'
import {paper} from './paper.js'

const MAX_ATLAS=2048
const PAD=8
const align16=n=>Math.ceil(n/16)*16
const pow2=n=>Math.min(MAX_ATLAS,1<<Math.ceil(Math.log2(Math.max(16,n))))

function uvInUnitRange(uv){
  const a=uv.array
  for(let i=0;i<a.length;i++){
    const v=a[i]
    if(v<-.001||v>1.001)return false
  }
  return true
}

function packIntoLimit(images,maxW){
  const sorted=[...images].sort((a,b)=>b.height-a.height||b.width-a.width)
  let w=16,y=16
  const shelves=[],rects=new Map()
  for(const img of sorted){
    const bw=align16(img.width+PAD*2),bh=align16(img.height+PAD*2)
    if(16+bw>maxW)return null
    let placed=false
    for(const shelf of shelves){
      if(shelf.h>=bh&&shelf.x+bw<=maxW){
        rects.set(img,{x:shelf.x,y:shelf.y,w:img.width,h:img.height})
        shelf.x+=bw
        if(shelf.x>w)w=shelf.x
        placed=true
        break
      }
    }
    if(!placed){
      if(y+bh>MAX_ATLAS)return null
      shelves.push({x:16+bw,y,h:bh})
      rects.set(img,{x:16,y,w:img.width,h:img.height})
      y+=bh
      if(16+bw>w)w=16+bw
    }
  }
  return {w,y,shelves,rects,aw:pow2(w),ah:pow2(y)}
}

function tryPlaceGroup(page,images){
  const sorted=[...images].sort((a,b)=>b.height-a.height||b.width-a.width)
  const snapShelves=page.shelves.map(s=>({...s}))
  let w=page.w,y=page.y
  const placedRects=[]
  for(const img of sorted){
    const bw=align16(img.width+PAD*2),bh=align16(img.height+PAD*2)
    let ok=false
    for(const shelf of snapShelves){
      if(shelf.h>=bh&&shelf.x+bw<=MAX_ATLAS){
        placedRects.push([img,{x:shelf.x,y:shelf.y,w:img.width,h:img.height}])
        shelf.x+=bw
        if(shelf.x>w)w=shelf.x
        ok=true
        break
      }
    }
    if(!ok){
      if(y+bh>MAX_ATLAS)return false
      snapShelves.push({x:16+bw,y,h:bh})
      placedRects.push([img,{x:16,y,w:img.width,h:img.height}])
      y+=bh
      if(16+bw>w)w=16+bw
    }
  }
  page.shelves=snapShelves
  page.w=w;page.y=y
  for(const [img,r] of placedRects)page.rects.set(img,r)
  return true
}

function optimizePageLayout(page){
  const imgs=[...page.rects.keys()]
  let best={w:page.w,y:page.y,rects:page.rects,aw:pow2(page.w),ah:pow2(page.y)}
  let bestArea=best.aw*best.ah
  for(const lim of [512,1024,2048]){
    const cand=packIntoLimit(imgs,lim)
    if(cand&&cand.aw*cand.ah<bestArea){
      best=cand;bestArea=cand.aw*cand.ah
    }
  }
  page.w=best.w;page.y=best.y;page.rects=best.rects;page.aw=best.aw;page.ah=best.ah
}

function renderPage(page,srcTex,anisotropy){
  optimizePageLayout(page)
  const aw=page.aw,ah=page.ah
  const canvas=document.createElement('canvas')
  canvas.width=aw;canvas.height=ah
  const c=paper(canvas)
  c.imageSmoothingEnabled=false
  for(const [img,{x,y,w,h}] of page.rects){
    c.drawImage(img,x,y,w,h)
    // Edge-clamp 8px gutter around each sub-image so linear & mipmap taps match ClampToEdgeWrapping.
    c.drawImage(img,0,0,w,1,x,y-PAD,w,PAD)
    c.drawImage(img,0,h-1,w,1,x,y+h,w,PAD)
    c.drawImage(img,0,0,1,h,x-PAD,y,PAD,h)
    c.drawImage(img,w-1,0,1,h,x+w,y,PAD,h)
    c.drawImage(img,0,0,1,1,x-PAD,y-PAD,PAD,PAD)
    c.drawImage(img,w-1,0,1,1,x+w,y-PAD,PAD,PAD)
    c.drawImage(img,0,h-1,1,1,x-PAD,y+h,PAD,PAD)
    c.drawImage(img,w-1,h-1,1,1,x+w,y+h,PAD,PAD)
  }
  const tex=new T.CanvasTexture(canvas)
  tex.colorSpace=srcTex.colorSpace
  tex.minFilter=srcTex.minFilter
  tex.magFilter=srcTex.magFilter
  tex.generateMipmaps=srcTex.generateMipmaps
  tex.anisotropy=anisotropy
  tex.wrapS=tex.wrapT=T.ClampToEdgeWrapping
  return {tex,aw,ah}
}

function mergeGroupMeshes(items,rects,aw,ah,repMat,atlasTex,parent){
  let points=0,indices=0
  let hasNorm=false,hasColor=false
  for(const o of items){
    const g=o.geometry
    const pCount=g.attributes.position.count
    points+=pCount
    indices+=g.index?g.index.count:pCount
    if(g.attributes.normal)hasNorm=true
    if(g.attributes.color)hasColor=true
  }
  const posArr=new Float32Array(points*3)
  const uvArr=new Float32Array(points*2)
  const normArr=hasNorm?new Int16Array(points*3):null
  const colorArr=hasColor?new Uint16Array(points*3):null
  const indexArr=points<65536?new Uint16Array(indices):new Uint32Array(indices)
  const invW=1/aw,invH=1/ah
  let vOff=0,iOff=0
  for(const o of items){
    const g=o.geometry
    const P=g.attributes.position,U=g.attributes.uv,N=g.attributes.normal,C=g.attributes.color
    const n=P.count
    posArr.set(P.array.subarray(0,n*3),vOff*3)
    const ua=U.array
    if(rects){
      const {x,y,w,h}=rects.get(o.material.map.image)
      for(let j=0;j<n;j++){
        const j2=j*2,k2=(vOff+j)*2
        const u=ua[j2]<0?0:ua[j2]>1?1:ua[j2]
        const v=ua[j2+1]<0?0:ua[j2+1]>1?1:ua[j2+1]
        uvArr[k2]=(x+u*w)*invW
        uvArr[k2+1]=1-(y+(1-v)*h)*invH
      }
    }else{
      uvArr.set(ua.subarray(0,n*2),vOff*2)
    }
    if(normArr){
      if(N&&N.array instanceof Int16Array)normArr.set(N.array.subarray(0,n*3),vOff*3)
      else if(N){
        for(let j=0;j<n;j++){
          const k3=(vOff+j)*3
          normArr[k3]=Math.round(N.getX(j)*32767)
          normArr[k3+1]=Math.round(N.getY(j)*32767)
          normArr[k3+2]=Math.round(N.getZ(j)*32767)
        }
      }
    }
    if(colorArr){
      if(C&&C.array instanceof Uint16Array)colorArr.set(C.array.subarray(0,n*3),vOff*3)
      else if(C){
        for(let j=0;j<n;j++){
          const k3=(vOff+j)*3
          colorArr[k3]=Math.round(C.getX(j)*65535)
          colorArr[k3+1]=Math.round(C.getY(j)*65535)
          colorArr[k3+2]=Math.round(C.getZ(j)*65535)
        }
      }else colorArr.fill(65535,vOff*3,(vOff+n)*3)
    }
    const idx=g.index?.array
    if(idx){
      for(let j=0;j<idx.length;j++)indexArr[iOff++]=vOff+idx[j]
    }else{
      for(let j=0;j<n;j++)indexArr[iOff++]=vOff+j
    }
    vOff+=n
  }
  const geo=new T.BufferGeometry()
  geo.setAttribute('position',new T.BufferAttribute(posArr,3))
  geo.setAttribute('uv',new T.BufferAttribute(uvArr,2))
  if(normArr)geo.setAttribute('normal',new T.BufferAttribute(normArr,3,true))
  if(colorArr)geo.setAttribute('color',new T.BufferAttribute(colorArr,3,true))
  geo.setIndex(new T.BufferAttribute(indexArr,1))
  geo.computeBoundingBox()
  geo.computeBoundingSphere()
  const mat=repMat.clone()
  mat.map=atlasTex
  mat.onBeforeCompile=repMat.onBeforeCompile
  mat.customProgramCacheKey=repMat.customProgramCacheKey
  mat.forceSinglePass=repMat.forceSinglePass
  mat.userData.lightKey=repMat.userData.lightKey
  const mesh=new T.Mesh(geo,mat)
  const first=items[0]
  mesh.name=(parent.name||'atlas')+' · 図版'
  mesh.renderOrder=first.renderOrder
  mesh.layers.mask=first.layers.mask
  mesh.userData.staticMatrix=true
  if(first.userData.belowRoad)mesh.userData.belowRoad=true
  mesh.matrixAutoUpdate=false
  return mesh
}

// Losslessly pack static non-wrapping decal/sign/poster CanvasTextures into
// globally shared 2048x2048 POT mip-padded atlases and merge draws per static parent.
export function packAtlases(scene,ctx){
  const {noMirror}=ctx
  const texRefs=new Map()
  const imgRefs=new Map()
  const imgGroups=new Map()
  scene.traverse(o=>{
    if(!o.material)return
    const mats=Array.isArray(o.material)?o.material:[o.material]
    for(const m of mats){
      if(m.map?.isCanvasTexture){
        texRefs.set(m.map,(texRefs.get(m.map)||0)+1)
        const img=m.map.image
        if(img){
          imgRefs.set(img,(imgRefs.get(img)||0)+1)
          if(o.parent){
            let gs=imgGroups.get(img)
            if(!gs){gs=new Set();imgGroups.set(img,gs)}
            gs.add(o.parent)
          }
        }
      }
      if(m.uniforms)for(const v of Object.values(m.uniforms)){
        if(v?.value?.isCanvasTexture){
          const t=v.value
          texRefs.set(t,(texRefs.get(t)||0)+1)
          if(t.image)imgRefs.set(t.image,(imgRefs.get(t.image)||0)+1)
        }
      }
    }
  })
  const byParent=new Map()
  scene.traverse(o=>{
    if(!o.isMesh||o.isInstancedMesh||Array.isArray(o.material))return
    if(!o.userData.staticMatrix||!o.parent?.userData.staticMatrix)return
    if(o.userData.skipSight||o.userData.keep)return
    const g=o.geometry,m=o.material
    if(!g||!g.attributes.uv||g.userData.ranges||g.userData.distant)return
    if(g.attributes.position.isInterleavedBufferAttribute||g.attributes.uv.isInterleavedBufferAttribute)return
    if(!m||!m.isMeshBasicMaterial||m.transparent||m.alphaMap||m.userData.changing)return
    // Cloth shader reads raw uv.y (1 - uv.y) as hanging sway weight; never remap its UVs.
    if(m.userData.lightKey?.endsWith('|1'))return
    const t=m.map
    if(!t||!t.isCanvasTexture||t.userData.changing)return
    if(t.wrapS!==T.ClampToEdgeWrapping||t.wrapT!==T.ClampToEdgeWrapping)return
    if(t.repeat.x!==1||t.repeat.y!==1||t.offset.x!==0||t.offset.y!==0||t.rotation!==0)return
    const img=t.image
    if(!img||img.width<4||img.height<4||img.width>1024||img.height>1024)return
    if((imgGroups.get(img)?.size||0)>4)return
    if(!uvInUnitRange(g.attributes.uv))return
    let list=byParent.get(o.parent)
    if(!list){list=[];byParent.set(o.parent,list)}
    list.push(o)
  })
  let savedCalls=0,atlases=0
  const releaseTex=[],releaseImg=[]
  const multiByTexKey=new Map()
  for(const [parent,list] of byParent){
    if(list.length<2)continue
    const buckets=new Map()
    for(const o of list){
      const m=o.material,t=m.map
      const key=[
        m.side,m.opacity,m.depthWrite,m.alphaTest,m.vertexColors,m.fog?1:0,m.toneMapped?1:0,m.blending,
        t.colorSpace,t.minFilter,t.magFilter,t.generateMipmaps?1:0,
        m.polygonOffset,m.polygonOffsetFactor,m.polygonOffsetUnits,
        m.color.r.toFixed(4),m.color.g.toFixed(4),m.color.b.toFixed(4),m.userData.lightKey||'',
        o.renderOrder,o.layers.mask,noMirror.has(o)?1:0,o.userData.belowRoad?1:0
      ].join('|')
      let arr=buckets.get(key)
      if(!arr){arr=[];buckets.set(key,arr)}
      arr.push(o)
    }
    for(const items of buckets.values()){
      if(items.length<2)continue
      const uniqueImgs=new Set()
      let maxAniso=1
      for(const o of items){
        uniqueImgs.add(o.material.map.image)
        if(o.material.map.anisotropy>maxAniso)maxAniso=o.material.map.anisotropy
      }
      // Fast path: all meshes in this bucket already share one texture -> merge without redrawing.
      if(uniqueImgs.size===1){
        const srcTex=items[0].material.map
        const merged=mergeGroupMeshes(items,null,1,1,items[0].material,srcTex,parent)
        texRefs.set(srcTex,(texRefs.get(srcTex)||0)+1)
        imgRefs.set(srcTex.image,(imgRefs.get(srcTex.image)||0)+1)
        if(noMirror.has(items[0]))noMirror.add(merged)
        parent.add(merged)
        for(const old of items){
          const t=old.material.map,im=t.image
          const tr=(texRefs.get(t)||1)-1;texRefs.set(t,tr)
          if(tr<=0)releaseTex.push(t)
          const ir=(imgRefs.get(im)||1)-1;imgRefs.set(im,ir)
          if(ir<=0)releaseImg.push(im)
          old.removeFromParent()
          old.geometry.dispose()
        }
        savedCalls+=items.length-1
        continue
      }
      const st=items[0].material.map
      const texKey=[st.colorSpace,st.minFilter,st.magFilter,st.generateMipmaps?1:0].join('|')
      let listTK=multiByTexKey.get(texKey)
      if(!listTK){listTK=[];multiByTexKey.set(texKey,listTK)}
      let area=0
      for(const im of uniqueImgs)area+=im.width*im.height
      listTK.push({parent,items,uniqueImgs,maxAniso,area,srcTex:st})
    }
  }
  // Globally pack multi-image buckets per texture sampling signature so small
  // per-district buckets share tightly filled 2048x2048 POT pages.
  for(const groupList of multiByTexKey.values()){
    groupList.sort((a,b)=>b.area-a.area)
    const pages=[]
    const imgToPage=new Map()
    const newPage=srcTex=>{
      const p={w:16,y:16,shelves:[],rects:new Map(),aniso:1,srcTex}
      pages.push(p)
      return p
    }
    for(const entry of groupList){
      const unplaced=[]
      const existingPages=new Set()
      for(const im of entry.uniqueImgs){
        const ep=imgToPage.get(im)
        if(ep)existingPages.add(ep)
        else unplaced.push(im)
      }
      if(unplaced.length){
        let target=null
        // Prefer an existing page that already holds images from this bucket so
        // the whole bucket lands on 1 draw call; otherwise try any page with room.
        for(const p of existingPages){
          if(tryPlaceGroup(p,unplaced)){target=p;break}
        }
        if(!target){
          for(const p of pages){
            if(existingPages.has(p))continue
            if(tryPlaceGroup(p,unplaced)){target=p;break}
          }
        }
        if(target){
          if(entry.maxAniso>target.aniso)target.aniso=entry.maxAniso
          for(const im of unplaced)imgToPage.set(im,target)
        }else{
          // Try a fresh page for the whole bucket; if it still exceeds one 2048x2048
          // page, pack image by image across pages.
          const fresh=newPage(entry.srcTex)
          if(tryPlaceGroup(fresh,unplaced)){
            fresh.aniso=Math.max(fresh.aniso,entry.maxAniso)
            for(const im of unplaced)imgToPage.set(im,fresh)
          }else{
            pages.pop()
            for(const im of unplaced){
              let ok=null
              for(const p of pages){if(tryPlaceGroup(p,[im])){ok=p;break}}
              if(!ok){ok=newPage(entry.srcTex);tryPlaceGroup(ok,[im])}
              ok.aniso=Math.max(ok.aniso,entry.maxAniso)
              imgToPage.set(im,ok)
            }
          }
        }
      }
      for(const im of entry.uniqueImgs){
        const p=imgToPage.get(im)
        if(p&&entry.maxAniso>p.aniso)p.aniso=entry.maxAniso
      }
    }
    for(const p of pages){
      const rendered=renderPage(p,p.srcTex,p.aniso)
      p.tex=rendered.tex;p.aw=rendered.aw;p.ah=rendered.ah
      atlases++
    }
    for(const {parent,items} of groupList){
      const byPage=new Map()
      for(const o of items){
        const p=imgToPage.get(o.material.map.image)
        let arr=byPage.get(p)
        if(!arr){arr=[];byPage.set(p,arr)}
        arr.push(o)
      }
      const dryFlag=noMirror.has(items[0])
      for(const [p,groupItems] of byPage){
        const merged=mergeGroupMeshes(groupItems,p.rects,p.aw,p.ah,groupItems[0].material,p.tex,parent)
        if(dryFlag)noMirror.add(merged)
        parent.add(merged)
        for(const old of groupItems){
          const t=old.material.map,im=t.image
          const tr=(texRefs.get(t)||1)-1;texRefs.set(t,tr)
          if(tr<=0)releaseTex.push(t)
          const ir=(imgRefs.get(im)||1)-1;imgRefs.set(im,ir)
          if(ir<=0)releaseImg.push(im)
          old.removeFromParent()
          old.geometry.dispose()
        }
        savedCalls+=groupItems.length-1
      }
    }
  }
  for(const t of releaseTex)t.dispose()
  for(const im of releaseImg){im.width=1;im.height=1}
  return {savedCalls,atlases,freedCanvases:releaseImg.length}
}
