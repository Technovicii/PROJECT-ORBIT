import { renderRaster,renderSvg } from './exportCodecs.ts'
import type { ExportScene } from './exportScene.ts'
import type { AssetReader,RenderOptions } from './exportSurface.ts'
type Asset=Awaited<ReturnType<AssetReader>>
let accept:((a:Asset)=>void)|undefined
const read:AssetReader=(id)=>new Promise(resolve=>{accept=resolve;self.postMessage({id})})
self.onmessage=async(e:MessageEvent<{asset?:Asset;scene?:ExportScene;options?:RenderOptions;format?:'png'|'jpg'|'svg'}>)=>{
  if('asset' in e.data){const received=accept;accept=undefined;received?.(e.data.asset);return}
  const {scene,options,format}=e.data
  if(!scene||!options||!format)return
  try{
    self.postMessage({started:true})
    const o={...options,onProgress:(progress:number)=>self.postMessage({progress})}
    const blob=format==='svg'?await renderSvg(scene,read,o):await renderRaster(scene,read,o,format)
    self.postMessage({blob})
  }catch(error){self.postMessage({error:error instanceof Error?error.message:'后台渲染失败。'})}
}
