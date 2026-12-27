// All sizes are conservative, local per-workbench admission limits, not browser heap guarantees.
export const PDF_LIMITS = Object.freeze({
  files:8, fileBytes:20*1024**2, totalBytes:48*1024**2, pages:200, pagePoints:14400,
  workingBytes:256*1024**2, outputs:100, previewImagePixels:12_000_000, previewCanvasBytes:16*1024**2, thumbCount:8, thumbSide:180, timeoutMs:45000,
})
export type Source = {id:string;name:string;file:File;count:number}
export type PageRef = {key:string;source:string;number:number;angle:number;offset:number;width:number;height:number}
export type Queue = {sources:Source[];pages:PageRef[]}
export type Mode = 'merge'|'extract'|'split'
export type Split = 'page'|'every'|'ranges'
export const wrap = (n:number) => (n%360+360)%360
export function parseRange(expr:string,limit:number):number[] {
  if (!expr.trim()) throw Error('页码不能为空。')
  if (expr.length>2000) throw Error('页码表达式过长。')
  const result:number[]=[],seen=new Set<number>()
  for (const part of expr.replaceAll('，',',').split(',')) {
    const match=/^\s*(\d+)(?:\s*[-–]\s*(\d+))?\s*$/.exec(part)
    if(!match)throw Error('页码格式无效，请使用 1,3-5,8。')
    const a=Number(match[1]),b=Number(match[2]??match[1])
    if(a<1||b>limit||a>limit||b<1)throw Error('页码越界：可用 1 至 '+limit+'。')
    if(b<a)throw Error('区间不能逆序。')
    for(let i=a;i<=b;i++){if(seen.has(i))throw Error('页码重复：'+i+'。');if(i<(result.at(-1)??0))throw Error('页码不能逆序；如需调整顺序，请重排页面队列。');seen.add(i);result.push(i)}
  }
  return result
}
export function movePage<T>(list:T[],from:number,to:number):T[]{
  if(from<0||to<0||from>=list.length||to>=list.length||from===to)return list
  const next=list.slice();const [item]=next.splice(from,1);next.splice(to,0,item);return next
}
// Moving a file makes its remaining pages contiguous, preserving their current relative order.
export function moveFile(q:Queue,from:number,to:number):Queue{
  const sources=movePage(q.sources,from,to);if(sources===q.sources)return q
  const moved=q.sources[from].id,dest=q.sources[to].id,block=q.pages.filter(p=>p.source===moved),rest=q.pages.filter(p=>p.source!==moved)
  const indices=rest.flatMap((p,i)=>p.source===dest?[i]:[])
  const index=indices.length?(from<to?indices.at(-1)!+1:indices[0]):rest.length
  return {sources,pages:[...rest.slice(0,index),...block,...rest.slice(index)]}
}
export function planOutput(pages:PageRef[], mode:Mode, selection:ReadonlySet<string>, split:Split, every:string, ranges:string):PageRef[][]{
  if(!pages.length)throw Error('请先导入至少一页。')
  if(mode==='merge')return [pages]
  if(mode==='extract'){const out=pages.filter(p=>selection.has(p.key));if(!out.length)throw Error('请先选择要提取的页面。');return [out]}
  let groups:PageRef[][]
  if(split==='ranges'){
    const seen=new Set<number>();groups=ranges.split(/[;；]/).map(x=>parseRange(x,pages.length).map(i=>{
      if(seen.has(i))throw Error('拆分区间含重复页：'+i+'。');seen.add(i);return pages[i-1]
    }))
  }else{
    const n=split==='page'?1:Number(every)
    if(!Number.isSafeInteger(n)||n<1||n>pages.length)throw Error('每份页数应为 1 至 '+pages.length+' 的整数。')
    groups=Array.from({length:Math.ceil(pages.length/n)},(_,i)=>pages.slice(n*i,n*(i+1)))
  }
  if(groups.length>PDF_LIMITS.outputs)throw Error('一次最多输出 '+PDF_LIMITS.outputs+' 份，请缩小拆分范围。')
  return groups
}
export function estimate(q:Queue,groups:PageRef[][]):number{
  // A source may be replicated across split outputs; shared fonts / image streams need not scale with page count.
  const bytes=new Map(q.sources.map(s=>[s.id,s.file.size]))
  const sourceBytes=q.sources.reduce((a,s)=>a+s.file.size,0)
  const previewScratch=2*4*PDF_LIMITS.previewImagePixels+PDF_LIMITS.thumbCount*PDF_LIMITS.thumbSide**2*4
  return 16*1024**2 + previewScratch + 3*sourceBytes+groups.reduce((a,group)=>a+group.length*128*1024+
    [...new Set(group.map(p=>p.source))].reduce((n,id)=>n+(bytes.get(id)??0),0)*2,0)
}
export function batchPreflight(q:Queue,files:File[]){
  if(q.sources.length+files.length>PDF_LIMITS.files)throw Error('最多 '+PDF_LIMITS.files+' 份 PDF，请分批。')
  if(files.some(f=>!f.size||f.size>PDF_LIMITS.fileBytes))throw Error('原件为空或单份超过 20 MiB，请分批。')
  if([...q.sources.map(s=>s.file),...files].reduce((n,f)=>n+f.size,0)>PDF_LIMITS.totalBytes)throw Error('原件总量超过 48 MiB，请分批。')
}
