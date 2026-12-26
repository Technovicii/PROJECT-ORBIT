// The model is independent of themed UI and camera zoom. Measure with the
// browser's own font shaper, never by inspecting editor DOM or private HTML.
export const exportFont='"Segoe UI", "Microsoft YaHei", system-ui, sans-serif'
export const fontSpec=(size:number,weight:number)=>weight+' '+size+'px '+exportFont
let measurer:OffscreenCanvasRenderingContext2D|CanvasRenderingContext2D|null=null
function context(){
  if(!measurer)measurer=typeof OffscreenCanvas!=='undefined'?new OffscreenCanvas(1,1).getContext('2d'):
    typeof document!=='undefined'?document.createElement('canvas').getContext('2d'):null
  if(!measurer)throw new Error('此环境无法测量字体，请在支持 Canvas 2D 的浏览器打开。')
  return measurer
}
export function metrics(s:string,size:number,weight:number){
  const c=context(); c.font=fontSpec(size,weight)
  return c.measureText(s)
}
const segmentation = typeof Intl.Segmenter==='function' ? new Intl.Segmenter('zh',{granularity:'grapheme'}) : null
const graphemes=(s:string)=>segmentation?Array.from(segmentation.segment(s),p=>p.segment):Array.from(s)
// Greedy CSS-like word wrapping. Measure each whole candidate (including
// kerning and combined emoji). Bisection bounds work for very long unbroken words.
export function wrapText(text:string,size:number,weight:number,width:number){
  const w=Math.max(1,width),out:string[]=[]
  for(const paragraph of text.replace(/\r\n?/g,'\n').replace(/\t/g,'    ').split('\n')){
    if(!paragraph){out.push('');continue}
    const gs=graphemes(paragraph)
    let start=0
    while(start<gs.length){
      const fits=(end:number)=>metrics(gs.slice(start,end).join(''),size,weight).width<=w
      let length=1
      while(start+length<gs.length&&fits(start+length))length*=2
      let hi=Math.min(gs.length,start+length),lo=start+1
      while(lo<hi){const mid=Math.ceil((lo+hi)/2);if(fits(mid))lo=mid;else hi=mid-1}
      let end=lo
      const word=(g?:string)=>!!g&&/^[\p{Script=Latin}\p{Number}_]/u.test(g)
      if(end<gs.length&&word(gs[end-1])&&word(gs[end])){
        let cut=end;while(cut>start&&word(gs[cut-1]))cut--
        if(cut>start)end=cut
      }
      out.push(gs.slice(start,end).join(''));start=end
    }
  }
  return out
}
export function truncateLabel(text:string,width:number){
  const s=text.replace(/[\t\n\r]/g,' ')
  if(metrics(s,12,400).width<=width)return s
  const gs=graphemes(s);let lo=0,hi=gs.length
  while(lo<hi){const m=Math.ceil((lo+hi)/2);if(metrics(gs.slice(0,m).join('')+'…',12,400).width<=width)lo=m;else hi=m-1}
  return gs.slice(0,lo).join('')+'…'
}
