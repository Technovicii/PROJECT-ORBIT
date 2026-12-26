import {boundedText} from '../model.ts'

/** Pure offline transfer format. The parser never constructs a document or resolves URLs. */
export const TRANSFER = { bytes:24*1024*1024, nodes:10_000, depth:32, imageBytes:512*1024, imageTotal:12*1024*1024, htmlTag:2*1024*1024 } as const
export type Picture = { data:string; mime:'image/png' }
export interface SourceFolder {key:string;parent:string|null;name:string}
export interface SourceLink {folder:string|null;url:string;title:string;note:string;tags:string[];createdAt?:number;updatedAt?:number;pin?:number;icon?:Picture;cover?:Picture}
export interface ImportSource {folders:SourceFolder[];links:SourceLink[];invalid:{title:string;reason:string}[]}

export function escapeHtml(s:string) {return s.replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!))}
function decodeEntities(s:string) {
  return s.replace(/&(amp|quot|apos|lt|gt|nbsp|#\d{1,8}|#x[\da-f]{1,8});/gi,(all,key:string)=>{
    if(key[0]!=='#') return ({amp:'&',quot:'"',apos:"'",lt:'<',gt:'>',nbsp:'\xa0'}[key.toLowerCase()]??all)
    const n=key[1].toLowerCase()==='x'?parseInt(key.slice(2),16):Number(key.slice(1))
    return n>0&&n<=0x10ffff&&!(n>=0xd800&&n<=0xdfff)?String.fromCodePoint(n):'\ufffd'
  })
}
function display(value:unknown,max:number,what:string,empty=true){
  const result=boundedText(value,max,what)
  if(!empty&&!result.trim())throw Error(what+'不能为空')
  return result
}
const named=(value:unknown,max:number,what:string,empty=true):string=>{
  if(typeof value!=='string'||value.length>max||(!empty&&!value.trim())) throw Error(what+'无效或过长')
  return value
}
function record(o:unknown,allowed:string[]):Record<string,unknown>{
  if(!o||typeof o!=='object'||Array.isArray(o)||Object.keys(o).some(k=>!allowed.includes(k)))throw Error('JSON 含未知字段或对象无效')
  return o as Record<string,unknown>
}
function stamp(v:unknown,what:string) {
  if(v===undefined)return undefined
  if(typeof v!=='number'||!Number.isSafeInteger(v)||v<0||v>8.64e15)throw Error(what+'无效')
  return v
}
function picture(v:unknown):Picture|undefined {
  if(v===undefined)return
  const o=record(v,['mime','data'])
  if(o.mime!=='image/png'||typeof o.data!=='string'||!o.data.startsWith('iVBORw0KGgo')||o.data.length>4*Math.ceil(TRANSFER.imageBytes/3)||o.data.length%4||!/^[A-Za-z0-9+/]+={0,2}$/.test(o.data))throw Error('图片必须是限额内的 PNG')
  return {mime:'image/png',data:o.data}
}
export function jsonSource(text:string):ImportSource {
  let value:unknown
  try{value=JSON.parse(text)}catch{throw Error('JSON 语法错误，请选择完整的 ORBIT 书签备份')}
  const o=record(value,['format','version','folders','bookmarks'])
  if(o.format!=='orbit.bookmarks'||o.version!==1)throw Error('不支持的 ORBIT 书签格式或版本')
  if(!Array.isArray(o.folders)||!Array.isArray(o.bookmarks)||o.folders.length+o.bookmarks.length>TRANSFER.nodes)throw Error('节点列表无效或超过 10000 项')
  const folders:SourceFolder[]=o.folders.map(f=>{
    const r=record(f,['key','parent','name'])
    return {key:named(r.key,100,'目录标识',false),parent:r.parent===null?null:named(r.parent,100,'父目录标识',false),name:display(r.name,100,'目录名称',false)}
  })
  const map=new Map(folders.map(f=>[f.key,f]))
  if(map.size!==folders.length)throw Error('目录标识重复')
  for (const f of folders) {
    let at:SourceFolder|undefined=f, depth=0
    while(at){if(++depth>TRANSFER.depth)throw Error('目录循环或层级超过 32 层'); if(at.parent===null)break;at=map.get(at.parent);if(!at)throw Error('目录引用无效')}
  }
  const links:SourceLink[]=[],invalid:ImportSource['invalid']=[]
  let pictureBytes=0
  for(const item of o.bookmarks) {
    const r=record(item,['folder','url','title','note','tags','pin','createdAt','updatedAt','icon','cover'])
    if(r.folder!==null&&(typeof r.folder!=='string'||!map.has(r.folder)))throw Error('书签引用的目录不存在')
    try{
      const tags=r.tags??[]
      if(!Array.isArray(tags)||tags.length>50)throw Error('标签过多或格式错误')
      const entry:SourceLink={folder:r.folder as string|null,url:named(r.url,8192,'网址',false),title:display(r.title??'',500,'标题'),note:display(r.note??'',10000,'备注'),tags:tags.map(t=>display(t,100,'标签',false)),createdAt:stamp(r.createdAt,'添加时间'),updatedAt:stamp(r.updatedAt,'修改时间'),pin:stamp(r.pin,'置顶排序'),icon:picture(r.icon),cover:picture(r.cover)}
      pictureBytes+=(entry.icon?.data.length??0)*.75+(entry.cover?.data.length??0)*.75
      links.push(entry)
    }catch(e){invalid.push({title:typeof r.title==='string'?r.title.slice(0,100):'未命名',reason:e instanceof Error?e.message:'无效书签'})}
  }
  if(pictureBytes>TRANSFER.imageTotal)throw Error('图片总量超过 12 MiB，请改用不含图片的备份')
  return {folders,links,invalid}
}

/** Scan only A/H3/DL and text. Comments, raw script/style contents and every other attribute are inert. */
export function htmlSource(text:string):ImportSource {
  const out:ImportSource={folders:[],links:[],invalid:[]},stack:(string|null)[]=[]
  let at=0, pending:string|null=null,rootSeen=false,raw='',fields=0
  let capture:{kind:'a'|'h3';label:string;url:string;date?:number}|null=null
  const close=()=>{
    if(!capture)return
    if(++fields>TRANSFER.nodes)throw Error('节点超过 10000 项')
    const title=decodeEntities(capture.label).trim(),folder=stack.at(-1)??null
    if(capture.kind==='h3'){
      display(title,100,'目录名称',false)
      pending='dir-'+fields;out.folders.push({key:pending,parent:folder,name:title})
    }else{
      if(!capture.url||capture.url.length>8192||[...title].length>500)out.invalid.push({title:title.slice(0,100),reason:'网址缺失或字段超长'})
      else out.links.push({folder,url:capture.url,title,note:'',tags:[],createdAt:capture.date})
    }
    capture=null
  }
  while(at<text.length){
    if(raw){const re=new RegExp('</'+raw+'\\s*>','ig');re.lastIndex=at;const end=re.exec(text);if(!end)break;at=re.lastIndex;raw='';continue}
    const left=text.indexOf('<',at),endText=left<0?text.length:left
    if(capture){if(capture.label.length+endText-at>10000)throw Error('标题字段过长');capture.label+=text.slice(at,endText)}
    if(left<0)break
    if(text.startsWith('<!--',left)){const end=text.indexOf('-->',left+4);if(end<0)throw Error('HTML 注释未结束');at=end+3;continue}
    let end=left+1,quote=''
    for(;end<text.length;end++){const c=text[end];if(end-left>TRANSFER.htmlTag)throw Error('HTML 标签过长');if(quote){if(c===quote)quote=''}else if(c==='"'||c==="'")quote=c;else if(c==='>')break}
    if(end===text.length)throw Error('HTML 标签未结束')
    const tag=text.slice(left+1,end);at=end+1
    const head=/^\s*(\/?)\s*([a-z][\w:-]*)/i.exec(tag)
    if(!head)continue
    const name=head[2].toLowerCase(),closing=!!head[1]
    if(!closing&&['script','style','textarea','title','iframe','xmp','noscript'].includes(name)){raw=name;continue}
    if(name==='a'||name==='h3'){
      close()
      if(!closing){
        let url='',date:number|undefined
        if(name==='a'){
          const attrs=/([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+)))?/g
          attrs.lastIndex=head[0].length;let m
          while((m=attrs.exec(tag))){
            const k=m[1].toLowerCase(),v=m[2]??m[3]??m[4]??''
            if(k==='href'&&!url)url=decodeEntities(v)
            if(k==='add_date'&&/^\d{1,11}$/.test(v))date=Number(v)*1000
          }
        }
        capture={kind:name,label:'',url,date}
      }
    }else if(name==='dl'){
      close()
      if(closing){if(!stack.length)throw Error('书签 HTML 目录层级不匹配');stack.pop()}
      else{if(stack.length>TRANSFER.depth)throw Error('目录层级超过 32 层');rootSeen=true;stack.push(pending??stack.at(-1)??null);pending=null}
    }else if(name==='dt')close()
  }
  close()
  if(!rootSeen||stack.length)throw Error('不是完整的 Netscape 书签 HTML：需要配对的 DL 目录')
  return out
}
export async function readSource(file:Blob) {
  if(!file.size||file.size>TRANSFER.bytes)throw Error('请选择非空、24 MiB 以内的书签文件')
  const data=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()).trimStart()
  return data.startsWith('{')?jsonSource(data):htmlSource(data)
}
