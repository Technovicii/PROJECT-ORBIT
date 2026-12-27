import {saveAutoIcon} from '../repository'
import {networkTarget,requestOptions} from './network'
import {cleanRaster} from './images'

async function readIcon(url:URL,signal:AbortSignal) {
  const r=await fetch(new URL('/favicon.ico',url.origin),requestOptions(signal,'GET'))
  if(!r.ok||(r.type==='opaque'||r.type==='opaqueredirect')||r.redirected||!r.body||Number(r.headers.get('Content-Length')??0)>512*1024)throw Error('站点图标不可读')
  const reader=r.body.getReader();let size=0;const parts:ArrayBuffer[]=[]
  try{for(;;){const {value,done}=await reader.read();if(done)break;if((size+=value.byteLength)>512*1024){await reader.cancel();throw Error('站点图标过大')}parts.push(new Uint8Array(value).buffer)}}finally{reader.releaseLock()}
  signal.throwIfAborted()
  const blob=new Blob(parts),bytes=new Uint8Array(await blob.arrayBuffer())
  if(bytes.length>=22&&bytes[0]===0&&bytes[1]===0&&bytes[2]===1&&bytes[3]===0){
    const view=new DataView(bytes.buffer),count=view.getUint16(4,true)
    if(count<1||count>32||6+16*count>bytes.length)throw Error('图标索引无效')
    // Decode only a bounded embedded PNG (not arbitrary ICO/DIB payloads).
    for(let i=0;i<count;i++){const p=6+16*i,n=view.getUint32(p+8,true),o=view.getUint32(p+12,true)
      if(o>=6+16*count&&n>=33&&o+n<=bytes.length&&view.getUint32(o)===0x89504e47)return cleanRaster(blob.slice(o,o+n),'icon')
    }
    throw Error('无可用的 PNG 图标')
  }
  return cleanRaster(blob,'icon')
}
// Session-only per-origin cache: never persisted or populated by navigation or import.
const cache=new Map<string,{at:number;blob?:Blob}>()
function remember(origin:string,blob?:Blob){cache.set(origin,{at:Date.now(),blob});if(cache.size>64)cache.delete(cache.keys().next().value!)}
let manualBusy=false
export async function obtainSiteIcon(id:string,url:string,revision:string,signal:AbortSignal){
  const target=networkTarget(url)
  if(manualBusy)throw Error('另一张图标正在获取，请稍候。')
  if(typeof AbortSignal.any!=='function'||typeof AbortSignal.timeout!=='function')throw Error('浏览器不支持可取消的安全获取，未发送请求。')
  const hit=cache.get(target.origin),age=hit?Date.now()-hit.at:Infinity
  if(hit&&!hit.blob&&age<30000)throw Error('本站刚刚获取失败，请在 30 秒后重试。')
  manualBusy=true
  try{
    let blob=hit?.blob&&age<24*3600_000?hit.blob:undefined
    if(!blob){try{blob=await readIcon(target,AbortSignal.any([signal,AbortSignal.timeout(5500)]));remember(target.origin,blob)}
      catch(e){if(!signal.aborted)remember(target.origin);throw e}}
    signal.throwIfAborted()
    return await saveAutoIcon(id,url,blob,revision,{signal})
  }finally{manualBusy=false}
}
export interface IconQueue {enqueue:(id:string,url:string,revision:string)=>void;stop:()=>void}
export function iconQueue():IconQueue{
  const parent=new AbortController(),jobs:{id:string;url:string;revision:string;target:URL}[]=[],pending=new Map<string,Promise<Blob>>()
  let active=0
  const fetchOne=(target:URL)=>{
    const origin=target.origin
    const hit=cache.get(origin)
    if(hit&&Date.now()-hit.at<(hit.blob?24*3600_000:3600_000))return hit.blob?Promise.resolve(hit.blob):Promise.reject(Error('稍后重试'))
    const loading=pending.get(origin);if(loading)return loading
    const t=readIcon(target,AbortSignal.any([parent.signal,AbortSignal.timeout(5500)]))
      .then(blob=>{remember(origin,blob);return blob})
      .catch(e=>{if(!parent.signal.aborted)remember(origin);throw e})
      .finally(()=>{pending.delete(origin);if(cache.size>64)cache.delete(cache.keys().next().value!)})
    pending.set(origin,t);return t
  }
  const drain=()=>{
    while(!parent.signal.aborted&&active<2&&jobs.length){
      const j=jobs.shift()!;active++
      void fetchOne(j.target).then(b=>{if(!parent.signal.aborted)return saveAutoIcon(j.id,j.url,b,j.revision)})
        .catch(()=>{/* Generic local initial is the intended fallback; do not log private URLs. */})
        .finally(()=>{active--;drain()})
    }
  }
  return {enqueue(id,url,revision){if(parent.signal.aborted||jobs.length>=48||typeof AbortSignal.any!=='function'||typeof AbortSignal.timeout!=='function')return
    try{const target=networkTarget(url);jobs.push({id,url,revision,target});drain()}catch{/* Private or parameterized target: no request. */}},
    stop(){parent.abort();jobs.length=0;cache.clear();pending.clear()}}
}
