// Static-page policy and object-preserving writer. This isolated worker has no network path.
import {PDFArray,PDFDict,PDFDocument,PDFName,PDFNumber,PDFRef,PDFStream,EncryptedPDFError,degrees,type PDFObject,type PDFPage} from 'pdf-lib'
import {PDF_LIMITS as L,wrap} from './model'
import type {CopyJob,CopyReply} from './copyProtocol'

class PolicyError extends Error {}
// v1.17.1 emits ES5 Error subclasses, whose prototype is Error (not EncryptedPDFError).
// Classify only the exact library-generated error, never expose its raw text.
const encryptedMessage=new EncryptedPDFError().message
const reject=(message:string):never=>{throw new PolicyError(message)}
const prohibitedKeys=new Map<string,string>()
function forbid(keys:string,message:string){for(const k of keys.split(' '))prohibitedKeys.set(k,message)}
forbid('AcroForm XFA SigFlags ByteRange Perms DocMDP FieldMDP','含数字签名或表单，不支持保真复制。')
forbid('EmbeddedFiles EF AF Collection RichMediaContent RichMediaSettings 3DD Movie Sound','含嵌入附件或媒体，不支持静态页复制。')
forbid('OpenAction AA JavaScript JS Launch SubmitForm ImportData URI','含脚本、链接或动作，不支持静态页复制。')
forbid('OCProperties OC OPI Alternates PresSteps Requirements','含图层或外部呈现要求，不支持静态页复制。')
const embeddedTypes=new Set(['EmbeddedFile','Filespec','RichMedia','Movie','Sound','3D','Screen'])
const layeredTypes=new Set(['OCG','OCMD'])
const actions=new Set(['JavaScript','Launch','GoTo','GoToR','GoToE','URI','Named','SubmitForm','ResetForm','ImportData','Hide','SetOCGState','Rendition','Movie','Sound','Thread','Trans','GoTo3DView'])
const key=(s:string)=>PDFName.of(s)
const limitObjects=90000,limitNodes=360000

function audit(doc:PDFDocument){
 if(doc.isEncrypted)reject('拒绝加密或有权限保护的 PDF。')
 const objects=doc.context.enumerateIndirectObjects()
 if(objects.length>limitObjects)reject('文档结构过于复杂，请分批或改用其他静态 PDF。')
 // Scan parsed objects, not byte substrings: escaped PDF names and indirect dictionaries are included.
 const seen=new Set<PDFObject>(),todo=objects.map(([,o])=>o)
 function resolve(value:PDFObject):PDFObject{
  const refs=new Set<PDFObject>()
  while(value instanceof PDFRef){
   if(refs.has(value)||refs.size>64)reject('PDF 对象引用循环。')
   refs.add(value);const next=doc.context.lookup(value)
   if(!next)reject('PDF 对象引用缺失。')
   value=next!
  }
  return value
 }
 let count=0
 while(todo.length){
  const item=todo.pop()!
  if(seen.has(item))continue;seen.add(item)
  if(++count>limitNodes)reject('文档结构超限，请分批处理。')
  if(item instanceof PDFRef){todo.push(resolve(item));continue}
  if(item instanceof PDFStream){
   // PDF stream dictionaries may refer to an external file rather than own stream bytes.
   if(['F','FFilter','FDecodeParms'].some(n=>item.dict.has(key(n))))reject('含外部文件流，不支持静态页复制。')
   todo.push(item.dict);continue
  }
  if(item instanceof PDFDict){
   for(const [name,value] of item.entries()){
    const k=name.decodeText(),prohibited=prohibitedKeys.get(k)
    if(prohibited)reject(prohibited)
    if(k==='Annots'){
     const annots=resolve(value)
     if(!(annots instanceof PDFArray)||annots.size()>0)reject('含批注、链接或交互元素，不支持静态页复制。')
    }
    if(k==='Ref')reject('含外部页面引用，不支持静态页复制。')
    if(k==='S'||k==='Type'||k==='Subtype'||k==='FT'){
     const actual=resolve(value)
     if(actual instanceof PDFName){
      const kind=actual.decodeText()
      if(kind==='Sig'||kind==='DocTimeStamp')reject('含数字签名，不支持保真复制。')
      if(kind==='Widget')reject('含交互表单，不支持保真复制。')
      if(embeddedTypes.has(kind))reject('含嵌入附件或媒体，不支持静态页复制。')
      if(layeredTypes.has(kind))reject('含图层或外部呈现要求，不支持静态页复制。')
      if(kind==='Action'||(k==='S'&&actions.has(kind)))reject('含脚本、链接或动作，不支持静态页复制。')
     }
    }
    // A non-finite or unreasonably large numeric token is invalid in this workbench.
    if(value instanceof PDFNumber&&(!Number.isFinite(value.asNumber())||Math.abs(value.asNumber())>Number.MAX_SAFE_INTEGER))reject('PDF 数值超限。')
    todo.push(value)
   }
  }else if(item instanceof PDFArray){
   if(item.size()>limitNodes)reject('PDF 数组结构超限。')
   for(let i=0;i<item.size();i++)todo.push(item.get(i))
  }
 }
}
async function load(file:File){
 if(!file.size||file.size>L.fileBytes)reject('单份 PDF 大小超限。')
 if(!new TextDecoder().decode(await file.slice(0,8).arrayBuffer()).startsWith('%PDF-'))reject('文件损坏或不是受支持的 PDF。')
 // No ignoreEncryption; malformed objects are errors rather than discarded/repaired silently.
 const doc=await PDFDocument.load(await file.arrayBuffer(),{updateMetadata:false,throwOnInvalidObject:true})
 audit(doc)
 return doc
}
async function process(job:CopyJob):Promise<CopyReply>{
 if(job.kind==='inspect'){
  const doc=await load(job.file),count=doc.getPageCount()
  if(count<1||count>job.remaining||count>L.pages)reject('总页数上限 '+L.pages+'，请缩小批次。')
  return {ok:true,count}
 }
 if(!job.pages.length||job.pages.length>L.pages||!job.sources.length||job.sources.length>L.files||
 job.sources.reduce((n,s)=>n+s.file.size,0)>L.totalBytes)reject('PDF 批次超限。')
 const output=await PDFDocument.create({updateMetadata:false})
 const slots=new Array<PDFPage>(job.pages.length),seen=new Set<string>()
 for(const p of job.pages){
  if(seen.has(p.key)||p.offset%90!==0||!Number.isSafeInteger(p.number)||p.number<1)reject('输出页引用无效。')
  seen.add(p.key)
 }
 for(const s of job.sources){
  const refs=job.pages.map((p,i)=>({p,i})).filter(x=>x.p.source===s.id)
  if(!refs.length)continue
  const src=await load(s.file)
  // One copyPages call per source shares fonts/images; index results explicitly into requested order.
  const copied=await output.copyPages(src,refs.map(({p})=>p.number-1))
  for(const [j,{p,i}] of refs.entries()){
   if(wrap(copied[j].getRotation().angle)!==wrap(p.angle))reject('源页旋转与预检不一致，未写入。')
   copied[j].setRotation(degrees(wrap(p.angle+p.offset)));slots[i]=copied[j]
  }
 }
 for(const p of slots){if(!p)reject('输出页引用失效。');output.addPage(p)}
 const bytes=await output.save({useObjectStreams:true,addDefaultPage:false,updateFieldAppearances:false})
 if(!bytes.length||bytes.length>job.maxBytes)reject('输出超过 128 MiB 总量，请分批。')
 return {ok:true,bytes:bytes.buffer as ArrayBuffer}
}
self.onmessage=async({data}:{data:CopyJob})=>{
 try{
  const result=await process(data)
  if(result.ok&&'bytes' in result)self.postMessage(result,{transfer:[result.bytes]})
  else self.postMessage(result)
 }catch(e){
  const message=e instanceof PolicyError?e.message:(e instanceof EncryptedPDFError||(e instanceof Error&&e.message===encryptedMessage))?'拒绝加密或需要密码的 PDF。':'文件损坏或含不受支持的 PDF 结构，未处理。'
  self.postMessage({ok:false,message} satisfies CopyReply)
 }
}
