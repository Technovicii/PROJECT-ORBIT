import {boundedText,LIMITS,normalizeUrl,type Bookmark,type Draft} from '../model'

export type PasteRow={line:number;title:string;host:string;reason:string;draft?:Draft}
export const MAX_PASTE_LINES=10000,MAX_PASTE_TEXT=2*1024*1024
export function* pasteRows(text:string,bookmarks:Bookmark[]):Generator<PasteRow>{
  if(text.length>MAX_PASTE_TEXT)throw Error('粘贴内容过大，请拆成每批最多 2 Mi 个字符。')
  const lines=text.split(/\r\n|[\r\n]/),known=new Map(bookmarks.map(b=>[b.canonicalUrl,b])),seen=new Set<string>()
  if(lines.length>MAX_PASTE_LINES)throw Error('每批最多 10000 行，请分批处理。')
  for(const [i,line] of lines.entries()){
    if(!line.trim())continue // Empty lines are separators, not sites.
    let title='',host=''
    try{
      const parts=line.split('\t')
      if(parts.length>2)throw Error('只支持“标题 + 一个制表符 + 网址”')
      const raw=parts[parts.length-1].trim(),u=normalizeUrl(raw);host=u.host
      title=boundedText(parts.length===2?parts[0].trim()||host:host,LIMITS.title,'标题')
      const existing=known.get(u.canonicalUrl),already=seen.has(u.canonicalUrl);seen.add(u.canonicalUrl)
      const reason=already?'粘贴内容内重复':existing?(existing.deletedAt===null?'库内已有':'回收站冲突'):''
      yield {line:i+1,title,host,reason,...(!reason?{draft:{url:u.url,title}}:{})}
    }catch(e){yield {line:i+1,title:title||line.slice(0,100),host,reason:(e as Error).message}}
  }
}
