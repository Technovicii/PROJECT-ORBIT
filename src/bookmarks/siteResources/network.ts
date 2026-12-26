import type {LinkCheck} from '../model'
const blockedNames=['localhost','local','localdomain','lan','internal','intranet','home','home.arpa','corp','test','invalid','onion','example']
/** Public DNS names only; conservatively skip *all* IP literals and parameterized destinations.
 * The browser enforces CORS, mixed-content and local-network boundaries. Never proxy or follow redirects. */
export function networkTarget(input:string):URL {
  let u:URL; try{u=new URL(input)}catch{throw Error('网址格式无效')}
  const name=u.hostname.toLowerCase().replace(/\.$/,'')
  if(!['https:','http:'].includes(u.protocol)||u.username||u.password||!name.includes('.')||/[^a-z0-9.-]/.test(name)||/^\d+(?:\.\d+)*$/.test(name)||blockedNames.some(n=>name===n||name.endsWith('.'+n))||!name.split('.').every(x=>/^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/.test(x)))throw Error('跳过本机、IP、内网或非公共目标')
  if(u.search||u.hash||u.port||/;|(?:token|secret|password|session|signature|api[_-]?key)[=/:]/i.test(decodeURIComponentSafe(u.pathname)))throw Error('跳过带参数、私有标识或非标准端口的网址')
  return u
}
function decodeURIComponentSafe(s:string){try{return decodeURIComponent(s)}catch{return s}}
export function checkStatus(status:number):LinkCheck['status'] {
  if(status>=200&&status<300)return 'reachable'
  if(status===404||status===410)return 'missing'
  if(status===401||status===403||status===407||status===429||status===451)return 'restricted'
  return 'unknown'
}
export function requestOptions(signal:AbortSignal,method:'HEAD'|'GET'):RequestInit {
  const options={signal,method,mode:'cors',redirect:'manual',credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store',targetAddressSpace:'public'} as RequestInit
  if(typeof window!=='undefined'){
    // Request construction is local. Older engines silently ignore unknown options;
    // do not probe sites there when a DNS name might resolve to the local network.
    const probe=new Request(window.location.href,options) as Request & {targetAddressSpace?:string}
    if(probe.targetAddressSpace!=='public')throw Error('浏览器不支持限定公共网络目标，未发送请求')
  }
  return options
}
export async function checkLink(url:string,signal:AbortSignal,timeoutMs=5500):Promise<LinkCheck>{
  const result=(status:LinkCheck['status'],reason:string)=>({status,reason,checkedAt:Date.now()})
  let target:URL;try{target=networkTarget(url)}catch(e){return result('unknown',(e as Error).message)}
  signal.throwIfAborted()
  if(typeof navigator!=='undefined'&&navigator.onLine===false)return result('unknown','设备离线，未发起请求')
  if(typeof AbortSignal.timeout!=='function'||typeof AbortSignal.any!=='function')return result('unknown','浏览器不支持可取消的安全探测，未发起请求')
  const timeout=AbortSignal.timeout(timeoutMs),combined=AbortSignal.any([timeout,signal])
  try{
    const r=await fetch(target.href,requestOptions(combined,'HEAD'))
    if(r.redirected||r.type==='opaqueredirect'||r.type==='opaque'||r.status===0)return result('unknown','重定向或响应不可读')
    const status=checkStatus(r.status)
    return result(status,r.status===405||r.status===501?'站点不支持 HEAD，无法确认':'HEAD HTTP '+r.status)
  }catch(e){signal.throwIfAborted();return result('unknown',timeout.aborted?'请求超时':e instanceof Error&&e.message.startsWith('浏览器不支持限定公共网络')?e.message:'浏览器限制、重定向或网络不可用')}
}
export const checkLabels:Record<LinkCheck['status'],string>={reachable:'可访问',missing:'可能失效',restricted:'需登录或受限',unknown:'无法确认'}
