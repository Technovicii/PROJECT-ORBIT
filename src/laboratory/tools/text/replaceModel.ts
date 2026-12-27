import {compareLineArrays, DIFF_MAX_LINES} from './lineDiff.ts'
import {checkText, TEXT_LIMIT} from './textModel.ts'

export const RULE_LIMIT = 24, FIELD_LIMIT = 2048, MATCH_LIMIT = 20_000, TIME_LIMIT_MS = 2500
export interface Rule {
  id:number; enabled:boolean; mode:'literal'|'regex'; find:string; replacement:string
  caseSensitive:boolean; global:boolean
}
export function newRule(id:number): Rule {
  return {id, enabled:true, mode:'literal', find:'', replacement:'', caseSensitive:true, global:true}
}
export interface RuleCount {hits:number; changed:number}
export interface DeltaLine {side:'+'|'-'; line:number; text:string}
export interface ReplaceResult {
  text:string; counts:RuleCount[]; hits:number; changed:number
  delta:{lines:DeltaLine[]; abbreviated:boolean}
}
export type ReplaceReply = {result:ReplaceResult}|{errors:{row:number|null; message:string}[]}

const fold = (s:string) => s.replace(/[.*+?^$\x7b\x7d()|[\]\\]/g,'\\$&')
const eolParts = (s:string) => s.match(/[^\r\n]*(?:\r\n|[\r\n])|[^\r\n]+$/g) ?? []
function visibleLine(s:string) {
  const text = s.replace(/(?:\r\n|[\r\n])$/, sep => sep==='\r\n'?' ⏎ CRLF':sep==='\r'?' ⏎ CR':' ⏎ LF')
  // Bound work in the DOM; clipboard and the result field retain the full, exact output.
  return text.length <= 320 ? text : text.slice(0,156)+' … '+text.slice(-156)
}
function previewDelta(before:string, after:string):ReplaceResult['delta'] {
  const lines:DeltaLine[]=[]
  if (before===after) return {lines,abbreviated:false}
  const a=eolParts(before), b=eolParts(after)
  let abbreviated=false
  function add(side:DeltaLine['side'],i:number) {
    if (lines.length===60) { abbreviated=true;return }
    const raw=side==='-'?a[i]:b[i]
    if (raw.length>310) abbreviated=true
    lines.push({side,line:i+1,text:visibleLine(raw)})
  }
  // The precise bounded LCS compares original line endings as well as text.
  if(Math.max(a.length,b.length)<=DIFF_MAX_LINES) {
    try {
      const d=compareLineArrays(a,b)
      for(const i of d.changes) {
        const r=d.rows[i]
        if(r.left!==null)add('-',r.left)
        if(r.right!==null)add('+',r.right)
      }
      return {lines,abbreviated}
    } catch { /* Large unmatched regions use bounded context rather than an unbounded LCS. */ }
  }
  let p=0,ae=a.length,be=b.length
  while(p<ae&&p<be&&a[p]===b[p])++p
  while(ae>p&&be>p&&a[ae-1]===b[be-1]){--ae;--be}
  for(let i=p;i<Math.min(p+30,ae);++i)add('-',i)
  for(let i=p;i<Math.min(p+30,be);++i)add('+',i)
  return {lines,abbreviated:true}
}

// Expand only standard JS replacement tokens against the *original* match. Literal mode
// bypasses this function, so a filename containing dollars never gains regex semantics.
function expand(template:string,match:RegExpExecArray,input:string,budget:number) {
  let out='',start=0
  function append(part:string) {
    if(out.length+part.length>budget) throw new Error('替换输出超过 131072 个 UTF-16 码元，请分段处理。')
    out+=part
  }
  for(let i=0;i<template.length;i++){
    if(template[i]!=='$'||i+1===template.length)continue
    const next=template[i+1]
    let value:string|undefined, consumed=1
    if(next==='$')value='$'
    else if(next==='&')value=match[0]
    else if(next.charCodeAt(0)===96)value=input.slice(0,match.index)
    else if(next==="'")value=input.slice(match.index+match[0].length)
    else if(next==='<'&&match.groups){
      const end=template.indexOf('>',i+2)
      if(end!==-1){value=match.groups[template.slice(i+2,end)]??'';consumed=end-i}
    }else if(next>='0'&&next<='9'){
      const first=+next, second=template[i+2], two=second!==undefined&&second>='0'&&second<='9'?first*10+(+second):0
      if(two>0&&two<match.length){value=match[two]??'';consumed=2}
      else if(first>0&&first<match.length)value=match[first]??''
    }
    if(value===undefined)continue
    append(template.slice(start,i));append(value);i+=consumed;start=i+1
  }
  append(template.slice(start))
  return out
}

// Called by the dedicated worker only, never runs a user regex on the UI thread.
export function runRules(source:string,rules:readonly Rule[]):ReplaceReply {
  try { checkText(source) } catch { return {errors:[{row:null,message:'原文最多 131072 个 UTF-16 码元，请分段处理。'}]} }
  if(!rules.length||rules.length>RULE_LIMIT)return {errors:[{row:null,message:'请设置 1 至 24 条规则。'}]}
  if(!rules.some(r=>r.enabled))return {errors:[{row:null,message:'请至少启用一条规则。'}]}
  const errors:{row:number;message:string}[]=[]
  const expressions=rules.map((r,i)=>{
    if(!r.enabled)return null
    if(!r.find||r.find.length>FIELD_LIMIT||r.replacement.length>FIELD_LIMIT){
      errors.push({row:i,message:r.find?'规则过长，每个字段最多 2048 个 UTF-16 码元。':'查找内容不可为空；需要零宽匹配请使用明确的正则表达式。'});return null
    }
    try{return new RegExp(r.mode==='regex'?r.find:fold(r.find),'gu'+(r.caseSensitive?'':'i'))}
    catch {errors.push({row:i,message:'正则表达式无效，请检查括号、转义与字符组。'});return null}
  })
  if(errors.length)return {errors}
  let text=source, hits=0, changed=0
  const counts:RuleCount[]=rules.map(()=>({hits:0,changed:0}))
  for(const [i,r] of rules.entries()){
    const regex=expressions[i];if(!regex)continue
    try{
      let pos=0,size=0
      const chunks:string[]=[]
      const add=(piece:string)=>{
        size+=piece.length
        if(size>TEXT_LIMIT)throw new Error('替换输出超过 131072 个 UTF-16 码元，请分段处理。')
        if(piece)chunks.push(piece)
      }
      let m:RegExpExecArray|null
      while((m=regex.exec(text))!==null){
        if(++hits>MATCH_LIMIT)throw new Error('合计匹配超过 20000 次，请缩小范围或分段处理。')
        counts[i].hits++
        add(text.slice(pos,m.index))
        const sub=r.mode==='literal'?r.replacement:expand(r.replacement,m,text,TEXT_LIMIT-size)
        if(sub!==m[0]){counts[i].changed++;changed++}
        add(sub);pos=m.index+m[0].length
        if(!r.global)break
        if(m[0]==='')regex.lastIndex+=(text.codePointAt(regex.lastIndex)??0)>0xffff?2:1
      }
      if(counts[i].hits){add(text.slice(pos));text=chunks.join('')}
    }catch(e){return {errors:[{row:i,message:e instanceof Error?e.message:'无法完成本条规则。'}]}}
  }
  return {result:{text,hits,changed,counts,delta:previewDelta(source,text)}}
}
