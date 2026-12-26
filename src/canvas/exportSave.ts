// Choose the file destination while the user is still inside the direct
// click activation. Encoding may take seconds and must never rely on stale
// activation or treat a canceled native picker as consent to a download.
type Writable={write:(data:Blob)=>Promise<void>;close:()=>Promise<void>;abort:(reason?:unknown)=>Promise<void>}
type NativeHandle={name:string;createWritable:()=>Promise<Writable>}
type Picker=(options:{suggestedName:string;types:{description:string;accept:Record<string,string[]>}[];excludeAcceptAllOption?:boolean})=>Promise<NativeHandle>
export type SaveTarget={kind:'picker';handle:NativeHandle;filename:string}|{kind:'download';filename:string}
// Extensions are picker hints only. The archive reader validates the contents
// without consulting the file name or browser-reported MIME type.
export const EDITABLE_EXTENSION='cvs'
const legacyEditableExtension='orbitcanvas'
const editableExtensions=[EDITABLE_EXTENSION,legacyEditableExtension]
const editableSuffixes=editableExtensions.map(ext=>'.'+ext)
export const EDITABLE_IMPORT_ACCEPT=editableSuffixes.join(',')
export const EDITABLE_LABEL=`ORBIT 可编辑画布（.${EDITABLE_EXTENSION}）`
export const EDITABLE_LEGACY_HINT=`兼容旧版 .${legacyEditableExtension}`
const formats:Record<string,{mime:string;label:string}>={png:{mime:'image/png',label:'PNG 图片'},jpg:{mime:'image/jpeg',label:'JPG 图片'},svg:{mime:'image/svg+xml',label:'SVG 矢量图'},pdf:{mime:'application/pdf',label:'PDF 文档'},[EDITABLE_EXTENSION]:{mime:'application/zip',label:EDITABLE_LABEL}}
const abort=(signal?:AbortSignal)=>{if(signal?.aborted)throw new DOMException('保存已取消。','AbortError')}
function outputExtension(extension:string):string{
  const ext=extension.replace(/^\./,'').toLowerCase()
  return editableExtensions.includes(ext)?EDITABLE_EXTENSION:ext
}
function editableStem(value:string):string{
  // Check suffixes before cleaning leading dots: ".cvs.orbitcanvas" is an
  // empty name, not a board titled "cvs". Keep every interior dot.
  let end=value.trimEnd().length
  while(end>0){
    const last=value[end-1]
    if(last==='.'||/\s/u.test(last)){end--;continue}
    const suffix=editableSuffixes.find(s=>end>=s.length&&value.slice(end-s.length,end).toLowerCase()===s)
    if(!suffix)break
    end-=suffix.length
  }
  return value.slice(0,end).replace(/^[.\s]+/u,'')
}
export function canvasFilename(title:string,extension:string):string{
  const ext=outputExtension(extension)
  if(!Object.hasOwn(formats,ext))throw new Error('未知导出文件格式。')
  const unsafe=new Set(['<','>',':','"','/','\\','|','?','*'])
  let value=Array.from(title.normalize('NFC'),c=>{const n=c.codePointAt(0)!;return unsafe.has(c)||n<32||n===127||n===0x200e||n===0x200f||n>=0x202a&&n<=0x202e||n>=0x2066&&n<=0x2069?'_':c}).join('').trim()
  if(ext===EDITABLE_EXTENSION)value=editableStem(value)
  else{
    value=value.replace(/^\.+|[. ]+$/g,'')
    value=value.replace(new RegExp('\\.'+ext+'$','i'),'').trim().replace(/[. ]+$/g,'')
  }
  if(/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(value))value='_'+value
  let stem=[...value].slice(0,120).join('')
  // Truncation can itself expose a terminal suffix or a trailing dot. Keep
  // repeated normalization (preview → native picker/download) idempotent.
  if(ext===EDITABLE_EXTENSION)stem=editableStem(stem)
  return (stem||'未命名画布')+'.'+ext
}
export async function chooseCanvasSave(filename:string,extension:string,signal?:AbortSignal):Promise<SaveTarget|null>{
  abort(signal)
  const ext=outputExtension(extension),format=formats[ext]
  const safe=canvasFilename(filename,ext)
  const picker=(window as unknown as {showSaveFilePicker?:Picker}).showSaveFilePicker
  if(typeof picker!=='function')return {kind:'download',filename:safe}
  try{
    const handle=await picker.call(window,{suggestedName:safe,types:[{description:format.label,accept:{[format.mime]:['.'+ext]}}],excludeAcceptAllOption:true})
    abort(signal)
    if(!handle||typeof handle.createWritable!=='function')throw Error('无法获取保存位置。')
    // A native dialog may let the user override even an exclusive extension
    // filter. Do not change the chosen path or silently fall back to download.
    if(ext===EDITABLE_EXTENSION&&(typeof handle.name!=='string'||handle.name!==canvasFilename(handle.name,EDITABLE_EXTENSION)))
      throw Error('请选择使用小写 .cvs 的规范文件名，未写入内容，请重新选择。')
    return {kind:'picker',handle,filename:handle.name}
  }catch(e){
    if(e instanceof DOMException&&e.name==='AbortError')return null
    // Unsupported or blocked picker: fallback creates a browser download,
    // explicitly not a confirmed physical save. Other I/O faults propagate.
    if(e instanceof DOMException&&['NotSupportedError','SecurityError'].includes(e.name))return {kind:'download',filename:safe}
    throw e
  }
}
const pendingUrls=new Set<string>()
function release(url:string){if(pendingUrls.delete(url))URL.revokeObjectURL(url)}
let listening=false
function cleanupListener(){if(listening)return;listening=true;window.addEventListener('pagehide',()=>{for(const url of pendingUrls)release(url)})}
export async function saveCanvasFile(blob:Blob,filename:string,signal?:AbortSignal,target?:SaveTarget):Promise<{kind:'saved'|'downloaded';filename:string}>{
  abort(signal)
  if(!(blob instanceof Blob)||blob.size<=0)throw Error('导出的文件为空，未保存。')
  if(target?.kind==='picker'){
    const w=await target.handle.createWritable()
    try{abort(signal);await w.write(blob);abort(signal);await w.close();return {kind:'saved',filename:target.filename}}
    catch(e){await w.abort(e).catch(()=>{});throw e}
  }
  const ext=(target?.filename??filename).split('.').at(-1)??'',safe=canvasFilename(target?.filename??filename,ext)
  const url=URL.createObjectURL(blob);pendingUrls.add(url);cleanupListener()
  const a=document.createElement('a')
  try{abort(signal);a.href=url;a.download=safe;document.body.appendChild(a);a.click()}
  catch(e){release(url);throw e}
  finally{a.remove()}
  // Some mobile/desktop browsers consume the Blob asynchronously after click.
  // Cancel prior to launch prevents a download; after launch browser owns it.
  window.setTimeout(()=>release(url),30_000)
  return {kind:'downloaded',filename:safe}
}
