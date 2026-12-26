import type { ExportScene } from './exportScene.ts'
import { renderRaster as directRaster,renderSvg as directSvg } from './exportCodecs.ts'
import { abort,initialize,type AssetReader,type RenderOptions } from './exportSurface.ts'
export { planExportSize,renderLimits,type AssetReader,type RenderOptions } from './exportSurface.ts'

// A 20 MiB image-header check or one very long Path2D can occupy a main
// thread even when the rest of the draw loop yields. Isolate expensive jobs.
// The worker is bundled locally; no CDN, user data URL or source file is fetched.
function heavy(scene:ExportScene,o:RenderOptions){
  return o.width*o.height>=800_000||scene.commands.length>=400||
    scene.commands.some(op=>op.kind==='image'||op.kind==='ink'&&op.d.length+op.texture.length>48_000)
}
async function render(scene:ExportScene,read:AssetReader,o:RenderOptions,format:'png'|'jpg'|'svg'){
  initialize(scene,o) // reject over-budget dimensions before even cloning commands to a worker
  if(heavy(scene,o)&&typeof Worker!=='undefined'&&typeof OffscreenCanvas!=='undefined'&&typeof createImageBitmap==='function'){
    const {default:LocalWorker}=await import('./exportRender.worker.ts?worker&inline');abort(o.signal)
    let worker:Worker|undefined
    // Browsers with CSP restrictions on local blob workers can still draw
    // cooperatively. Never fall back after a real rendering error or cancellation.
    try{worker=new LocalWorker()}catch{ /* use the same bounded local renderer */ }
    if(worker){
      const runner=worker
      return await new Promise<Blob>((resolve,reject)=>{
        let done=false,started=false
        const cleanup=()=>{done=true;runner.terminate();o.signal?.removeEventListener('abort',stop)}
        const stop=()=>{if(!done){cleanup();reject(new DOMException('导出已取消。','AbortError'))}}
        o.signal?.addEventListener('abort',stop,{once:true})
        runner.onerror=()=>{if(!done){
          cleanup()
          if(!started&&!o.signal?.aborted){
            const fallback=format==='svg'?directSvg(scene,read,o):directRaster(scene,read,o,format)
            fallback.then(resolve,reject)
          }else reject(new Error('后台渲染未能完成。请降低输出尺寸后重试。'))
        }}
        runner.onmessage=async(e:MessageEvent<{started?:boolean;progress?:number;id?:string;blob?:Blob;error?:string}>)=>{
          if(done)return
          if(e.data.started){started=true;return}
          if(e.data.progress!==undefined){o.onProgress?.(e.data.progress);return}
          if(e.data.id!==undefined){
            try{const a=await read(e.data.id)
              if(!done)runner.postMessage({asset:a?{id:a.id,blob:a.blob}:null})}
            catch(err){if(!done){cleanup();reject(err)}}
            return
          }
          cleanup()
          if(e.data.blob)resolve(e.data.blob)
          else reject(new Error(e.data.error||'后台渲染失败。'))
        }
        const data={width:o.width,height:o.height,bounds:o.bounds,background:o.background,grid:o.grid,allowEmpty:o.allowEmpty,quality:o.quality}
        try{runner.postMessage({scene,options:data,format})}catch(err){cleanup();reject(err)}
      })
    }
  }
  return format==='svg'?await directSvg(scene,read,o):await directRaster(scene,read,o,format)
}
export function renderRaster(scene:ExportScene,read:AssetReader,o:RenderOptions,format:'png'|'jpg'){return render(scene,read,o,format)}
export function renderSvg(scene:ExportScene,read:AssetReader,o:RenderOptions){return render(scene,read,o,'svg')}
