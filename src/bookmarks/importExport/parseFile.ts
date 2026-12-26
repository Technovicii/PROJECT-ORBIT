import {type ImportSource} from './format'
export function parseFile(file:File,signal:AbortSignal):Promise<ImportSource>{
  signal.throwIfAborted()
  return new Promise((yes,no)=>{
    const w=new Worker(new URL('./parse.worker.ts',import.meta.url),{type:'module'})
    const stop=()=>{w.terminate();signal.removeEventListener('abort',abort)}
    const abort=()=>{stop();no(new DOMException('已取消','AbortError'))}
    signal.addEventListener('abort',abort,{once:true})
    w.onmessage=({data})=>{stop();if(data.error)no(Error(data.error));else yes(data.source)}
    w.onerror=()=>{stop();no(Error('本地解析器不可用，请关闭后重新打开'))}
    w.postMessage(file)
  })
}
