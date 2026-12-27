import {checkText} from './textModel.ts'
export const DIFF_MAX_LINES = 6000, DIFF_MAX_CELLS = 2_500_000
export type DiffRow = { kind:'same'|'added'|'removed'|'modified'; left:number|null; right:number|null }
export type DiffData = { rows:DiffRow[]; changes:number[]; counts:{added:number;removed:number;modified:number}; matrixBytes:number }
export function textLines(s: string) { return s ? s.split(/\r\n|[\r\n]/) : [] }

/** Strip equal prefix/suffix before bounded LCS; coalesce unmatched neighbouring changes into replacements. */
export function diffLines(left: string, right: string, ignoreWhitespace = false): DiffData {
  checkText(left); checkText(right)
  const norm = (s: string) => { const l = textLines(s); return ignoreWhitespace ? l.map(x => x.replace(/\s/gu,'')) : l }
  return compareLineArrays(norm(left),norm(right))
}

export function compareLineArrays(a: string[], b: string[]): DiffData {
  if (Math.max(a.length,b.length) > DIFF_MAX_LINES) throw new Error('每侧最多比较 6000 行，请分段处理。')
  let start = 0, endA = a.length, endB = b.length
  while (start < endA && start < endB && a[start] === b[start]) ++start
  while (endA > start && endB > start && a[endA-1] === b[endB-1]) { --endA; --endB }
  const w = endB-start+1, h = endA-start+1
  if (w*h > DIFF_MAX_CELLS) throw new Error('差异区过大，请分段比较（上限 250 万个比较单元）。')
  const dp = new Uint16Array(w*h)
  for (let i=h-2; i>=0; --i) for (let j=w-2;j>=0;--j) {
    const k=i*w+j
    dp[k]=a[start+i]===b[start+j] ? dp[k+w+1]+1 : Math.max(dp[k+w],dp[k+1])
  }
  const rows:DiffRow[]=[], changes:number[]=[], counts={added:0,removed:0,modified:0}
  function row(kind:DiffRow['kind'], l:number|null,r:number|null) {
    if (kind!=='same') { changes.push(rows.length); ++counts[kind] }
    rows.push({kind,left:l,right:r})
  }
  for (let i=0;i<start;++i) row('same',i,i)
  let x=start,y=start, l=start, r=start
  function flush() {
    while(l<x&&r<y) row('modified',l++,r++)
    while(l<x) row('removed',l++,null)
    while(r<y) row('added',null,r++)
  }
  while(x<endA&&y<endB) {
    if(a[x]===b[y]) { flush(); row('same',x++,y++); l=x;r=y }
    else { const k=(x-start)*w+y-start; if(dp[k+w]>=dp[k+1]) ++x; else ++y }
  }
  x=endA;y=endB;flush()
  while(x<a.length) row('same',x++,y++)
  return {rows,changes,counts,matrixBytes:dp.byteLength}
}
