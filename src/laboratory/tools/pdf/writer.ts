import {PDF_LIMITS as L,estimate,wrap,type PageRef,type Queue} from './model'
import {openPdf,check,abortable} from './reader'
import {copyStatic} from './copyClient'
import {MEDIA_LIMITS} from '../mediaShared/limits'
export async function writeOutputs(q:Queue,groups:PageRef[][],names:string[],outer:AbortSignal,onProgress:(i:number)=>void){
 if(estimate(q,groups)>L.workingBytes)throw Error('预计内存超过 256 MiB，请分批或缩小拆分范围。')
 const entries:{name:string;blob:Blob}[]=[];let total=0
 for(const [i,group] of groups.entries()){
  check(outer);const deadline=AbortSignal.timeout(L.timeoutMs),signal=AbortSignal.any([outer,deadline])
  try{
   const blob=await copyStatic(q.sources.filter(s=>group.some(p=>p.source===s.id)),group,MEDIA_LIMITS.maxOutputBytes-total,signal);check(signal)
   total+=blob.size;if(total>MEDIA_LIMITS.maxOutputBytes)throw Error('输出超过 128 MiB，请分批。')
   const r=await openPdf(blob,signal)
   try{
    if(r.doc.numPages!==group.length)throw Error('输出页数回读不一致，未保存。')
    for(const [j,p] of group.entries()){
     check(signal);const page=await abortable(r.doc.getPage(j+1),signal)
     try{
      const {width,height}=page.getViewport({scale:1,rotation:0})
      if(wrap(page.rotate)!==wrap(p.angle+p.offset)||Math.abs(width-p.width)>.02||Math.abs(height-p.height)>.02)throw Error('输出旋转或页面尺寸回读不一致，未保存。')
     }finally{page.cleanup()}
    }
   }finally{r.close()}
   entries.push({name:names[i],blob});onProgress(i+1)
  }catch(e){if(deadline.aborted&&!outer.aborted)throw Error('单份 PDF 处理超时，请分批。');throw e}
 }
 return entries
}
