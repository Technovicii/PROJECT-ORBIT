import { buildExportScene,type ExportScene,type ExportScope,type ExportSnapshot } from './exportScene.ts'
// Workers use device-local fonts; only bundled same-origin code is loaded.
// No IndexedDB, original image bytes or network credentials cross this boundary.
export async function buildExportSceneAsync(snapshot:ExportSnapshot,scope:ExportScope,signal?:AbortSignal):Promise<ExportScene>{
  signal?.throwIfAborted()
  const {nodes,edges,groups}=snapshot
  const large=nodes.length+edges.length>200||nodes.some(n=>n.kind==='stroke'?n.paths.some(p=>p.length>100):n.kind==='geometry'?n.points.length>100:n.kind!=='image'&&n.text.length>1024)
  if(large&&typeof Worker!=='undefined'&&typeof OffscreenCanvas!=='undefined'){
    const worker=new Worker(new URL('./exportScene.worker.ts',import.meta.url),{type:'module'})
    return await new Promise((resolve,reject)=>{
      const cleanup=()=>{worker.terminate();signal?.removeEventListener('abort',stop)}
      const stop=()=>{cleanup();reject(new DOMException('已取消生成场景。','AbortError'))}
      signal?.addEventListener('abort',stop,{once:true})
      worker.onerror=()=>{cleanup();reject(new Error('后台场景准备失败，请缩小范围后重试。'))}
      worker.onmessage=(e:MessageEvent<{scene?:ExportScene;error?:string}>)=>{
        cleanup();if(!e.data.scene){reject(new Error(e.data.error||'无法生成导出指令。'));return}
        const scene=e.data.scene
        scene.commands.forEach(c=>{Object.freeze(c.bounds);if(c.transform)Object.freeze(c.transform);if(c.kind==='image'&&c.imageBounds)Object.freeze(c.imageBounds);if(c.kind==='text'&&c.clip)Object.freeze(c.clip);Object.freeze(c)})
        if(scene.extensionClip)Object.freeze(scene.extensionClip)
        Object.freeze(scene.commands);Object.freeze(scene.bounds);resolve(Object.freeze(scene))
      }
      // Editable raw baseline points are never part of a visible export.
      // Exclude them before structured-cloning the render-only worker input.
      const rendered=nodes.map(n=>{
        if(n.kind!=='stroke'||!n.basePaths)return n
        const copy={...n};delete copy.basePaths;return copy
      })
      try{worker.postMessage({snapshot:{nodes:rendered,edges,groups},scope})}catch(error){cleanup();reject(error)}
    })
  }
  if(large){
    // On old browsers, don't silently fall back to uninterruptible huge scene shaping.
    const work=nodes.reduce((total,n)=>total+(n.kind==='stroke'?n.paths.reduce((p,line)=>p+line.length,0):n.kind==='image'?1:n.kind==='geometry'?n.points.length:n.text.length),0)
    if(work>16_000||nodes.length+edges.length>2_000)throw new Error('当前浏览器不支持大场景后台准备，请使用支持 Worker 与 OffscreenCanvas 的浏览器。')
  }
  await new Promise<void>(r=>setTimeout(r,0));signal?.throwIfAborted()
  return buildExportScene({nodes,edges,groups},scope)
}
