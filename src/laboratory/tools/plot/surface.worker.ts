import {buildSurfacePair,type SurfaceArgs} from './surfaceMesh.ts'
self.onmessage=(e:MessageEvent<{id:string;args:SurfaceArgs}>)=>{
  const {id,args}=e.data
  try {
    const mesh=buildSurfacePair(args)
    self.postMessage({id,mesh},{transfer:[mesh.fast.triangles.buffer,mesh.fine.triangles.buffer]})
  }catch(e){self.postMessage({id,error:e instanceof Error?e.message:'曲面计算失败。'})}
}
