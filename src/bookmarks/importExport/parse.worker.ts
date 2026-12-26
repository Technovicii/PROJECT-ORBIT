import {readSource} from './format'
self.onmessage=async (ev:MessageEvent<Blob>)=>{
  try{self.postMessage({source:await readSource(ev.data)})}catch(e){self.postMessage({error:e instanceof Error?e.message:'书签解析失败'})}
}
