import {runRules,type Rule} from './replaceModel'
self.onmessage=({data}:MessageEvent<{source:string;rules:Rule[]}>)=>{
  try {self.postMessage(runRules(data.source,data.rules))}
  catch {self.postMessage({errors:[{row:null,message:'本地替换未完成，请分段重试。'}]})}
}
