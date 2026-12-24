import type { ReactNode } from 'react'
import { PREVIEW_LIMITS } from './previewPolicy'

// Deliberately small, bounded, passive subset. Never parse raw HTML, never create an image or load a URL.
export function markdownBlocks(input: string) {
  const lines=input.split(/\r?\n/), out:ReactNode[]=[]
  let nodes=0
  function budget(n=1){ if((nodes+=n)>PREVIEW_LIMITS.markdownNodes)throw Error('Markdown 结构过长，已改为纯文本显示。') }
  function inline(s:string):ReactNode[]{
    const result:ReactNode[]=[];let p=0
    const tokens=/!?\[([^[\]\n]{1,200})\]\(([^()\s]{1,2048})\)|`([^`\n]{1,500})`/g
    for(const m of s.matchAll(tokens)){budget(2); result.push(s.slice(p,m.index));p=m.index+m[0].length
      if(m[3]!==undefined)result.push(<code key={m.index}>{m[3]}</code>)
      else if(m[0].startsWith('!'))result.push(`［图片：${m[1]}］`)
      else {let href='';try {const u=new URL(m[2]);if(['http:','https:'].includes(u.protocol))href=u.href}catch{/* plain text */}
        result.push(href?<a key={m.index} href={href} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{m[1]}</a>:m[1])}
    }return [...result,s.slice(p)]
  }
  const cells=(s:string)=>s.trim().replace(/^\||\|$/g,'').split('|').map(x=>x.trim())
  for(let i=0;i<lines.length;){const line=lines[i++],key=i;if(!line.trim())continue;budget()
    if(/^```/.test(line)){const code=[];while(i<lines.length&&!/^```\s*$/.test(lines[i]))code.push(lines[i++]);i++;out.push(<pre key={key}><code>{code.join('\n')}</code></pre>);continue}
    const header=/^(#{1,6})\s+(.*)$/.exec(line);if(header){const H=(['h1','h2','h3','h4','h5','h6'] as const)[header[1].length-1];out.push(<H key={key}>{inline(header[2])}</H>);continue}
    const bullets=/^\s*[-*+]\s+/,nums=/^\s*\d+\.\s+/,list=bullets.test(line)?bullets:nums.test(line)?nums:null
    if(list){let value=line;const items=[];const List=list===nums?'ol':'ul';for(;;){budget();items.push(<li key={i}>{inline(value.replace(list,''))}</li>);if(i>=lines.length||!list.test(lines[i]))break;value=lines[i++]}out.push(<List key={key}>{items}</List>);continue}
    if(line.includes('|') && i<lines.length && /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(lines[i])){i++;const head=cells(line);budget(head.length);const rows=[]
      while(i<lines.length && lines[i].includes('|')){const row=cells(lines[i++]);budget(1+row.length);rows.push(<tr key={i}>{row.map((c,j)=><td key={j}>{inline(c)}</td>)}</tr>)}
      out.push(<table key={key}><thead><tr>{head.map((c,j)=><th key={j}>{inline(c)}</th>)}</tr></thead><tbody>{rows}</tbody></table>);continue}
    out.push(<p key={key}>{inline(line)}</p>)
  }return out
}
