import * as T from 'three'

let tableBuf=null,redirectBuf=null,uniqueBuf=null
export function releaseCompactScratch(){
  tableBuf=redirectBuf=uniqueBuf=null
}

// Index exact duplicate vertex records in a baked draw. Using a byte-for-byte
// match preserves hard normals, label seams, opposite faces and painted edges.
// The index order is unchanged, including the distant-detail ranges.
export function compact(g,index,countFull=index.length){
  const attributes=g.attributes
  const count=attributes.position.count
  if(count<293||countFull>count*2.718)return index
  const xyz=attributes.position.array
  const u32=new Uint32Array(xyz.buffer,xyz.byteOffset,xyz.length)
  const cap=1<<Math.ceil(Math.log2(count*1.75))
  if(!tableBuf||tableBuf.length<cap)tableBuf=new Uint32Array(cap)
  else tableBuf.fill(0,0,cap)
  if(!redirectBuf||redirectBuf.length<count){
    redirectBuf=new Uint32Array(count)
    uniqueBuf=new Uint32Array(count)
  }
  const table=tableBuf,redirect=redirectBuf,unique=uniqueBuf
  const mask=cap-1
  const rgb=attributes.color?.array,normals=attributes.normal?.array,uv=attributes.uv?.array
  let hit=0
  next:for(let k=0;k<count;k++){
    const i=k*3,k2=k*2
    const x=xyz[i],y=xyz[i+1],z=xyz[i+2]
    let hx=u32[i],hy=u32[i+1],hz=u32[i+2]
    if(hx===0x80000000)hx=0
    if(hy===0x80000000)hy=0
    if(hz===0x80000000)hz=0
    let h=(Math.imul(hx,73856093)^Math.imul(hy,19349663)^Math.imul(hz,83492791))
    if(normals)h^=Math.imul(normals[i]^normals[i+1]<<11^normals[i+2]<<22,2654435761)
    if(rgb)h^=Math.imul(rgb[i]^rgb[i+1]<<16,2246822519)
    let cell=h&mask
    let entry=table[cell]
    while(entry){
      const n=entry-1,j=n*3
      if(xyz[j]===x&&xyz[j+1]===y&&xyz[j+2]===z
        &&(!normals||(normals[i]===normals[j]&&normals[i+1]===normals[j+1]&&normals[i+2]===normals[j+2]))
        &&(!rgb||(rgb[i]===rgb[j]&&rgb[i+1]===rgb[j+1]&&rgb[i+2]===rgb[j+2]))
        &&(!uv||(uv[k2]===uv[n*2]&&uv[k2+1]===uv[n*2+1]))){
        redirect[k]=redirect[n]
        continue next
      }
      cell=(cell+1)&mask
      entry=table[cell]
    }
    table[cell]=k+1
    redirect[k]=hit;unique[hit++]=k
  }
  if(hit>count*.925)return index
  const result=hit<65536&&index.BYTES_PER_ELEMENT>2?new Uint16Array(index.length):index
  for(let i=0;i<index.length;i++)result[i]=redirect[index[i]]
  for(const [name,a] of Object.entries(attributes)){
    const data=a.array,size=a.itemSize
    const packed=new data.constructor(hit*size)
    if(size===3){
      for(let i=0;i<hit;i++){
        const s=unique[i]*3,d=i*3
        packed[d]=data[s];packed[d+1]=data[s+1];packed[d+2]=data[s+2]
      }
    }else if(size===2){
      for(let i=0;i<hit;i++){
        const s=unique[i]*2,d=i*2
        packed[d]=data[s];packed[d+1]=data[s+1]
      }
    }else{
      for(let i=0;i<hit;i++){
        const offset=unique[i]*size
        for(let j=0;j<size;j++)packed[i*size+j]=data[offset+j]
      }
    }
    g.setAttribute(name,new T.BufferAttribute(packed,size,a.normalized))
  }
  return result
}

