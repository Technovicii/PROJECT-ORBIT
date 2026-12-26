import { useId, useRef, useState } from 'react'
import { FileArchive, FolderOpen, ShieldCheck } from 'lucide-react'
import type { Board } from './model'
import { CanvasFileDialog } from './CanvasFileDialog'
import { fileError, sizeLabel, useFileOperation } from './fileOperation'
import {
  canvasFilename, chooseCanvasSave, saveCanvasFile,
  EDITABLE_EXTENSION, EDITABLE_IMPORT_ACCEPT, EDITABLE_LABEL, EDITABLE_LEGACY_HINT,
} from './exportSave'
import type { PreparedEditableArchive } from './editableArchive'

export function CanvasTransferDialog({board,close,openBoard}:{
  board?:Board;close():void;openBoard?:(b:Board)=>void
}){
  const [filename,setFilename]=useState(board?.title??''), [file,setFile]=useState<File|null>(null)
  const [prepared,setPrepared]=useState<PreparedEditableArchive|null>(null),[restored,setRestored]=useState<Board|null>(null)
  const [progress,setProgress]=useState(''),[error,setError]=useState(''),[message,setMessage]=useState('')
  const activeRef=useFileOperation(), chooser=useRef<HTMLInputElement>(null)
  const previewId=useId()
  const suggestedName=board?canvasFilename(filename,EDITABLE_EXTENSION):''
  function begin(label:string){
    if(activeRef.current)return null
    const c=new AbortController();activeRef.current=c;setProgress(label);setError('');setMessage('');return c
  }
  function opts(c:AbortController){return {signal:c.signal,onProgress:(phase:string,done:number,total:number)=>{if(activeRef.current===c&&!c.signal.aborted)setProgress(phase+' · '+done+' / '+total)}}}
  function finish(c:AbortController){if(activeRef.current===c){activeRef.current=null;setProgress('')}}
  function fail(c:AbortController,e:unknown){if(activeRef.current===c)setError(c.signal.aborted?'已取消，未完成本次操作。':fileError(e))}
  function cancel(){if(activeRef.current)activeRef.current.abort();else close()}
  async function inspect(selected:File){
    const c=begin('正在校验文件、结构与原始素材…');if(!c)return
    setFile(selected);setPrepared(null);setRestored(null)
    try{
      const {inspectEditableArchive}=await import('./editableArchive')
      const result=await inspectEditableArchive(selected,opts(c));c.signal.throwIfAborted()
      if(activeRef.current===c)setPrepared(result)
    }catch(e){fail(c,e)}finally{finish(c)}
  }
  async function restore(){
    if(!prepared||restored)return
    const c=begin('正在创建独立画布…');if(!c)return
    try{
      const {importEditableArchive}=await import('./editableArchive')
      const result=await importEditableArchive(prepared,opts(c))
      if(activeRef.current===c){setRestored(result);setPrepared(null);setFile(null);setMessage('导入完成；已创建独立画布，原有画布未被替换。')}
    }catch(e){fail(c,e)}finally{finish(c)}
  }
  async function save(){
    if(!board)return
    const c=begin('等待选择保存位置…');if(!c)return
    try{
      const dest=await chooseCanvasSave(suggestedName,EDITABLE_EXTENSION,c.signal)
      if(!dest){setMessage('已取消保存，可重新尝试。');return}
      setProgress('正在准备并编码完整画布…')
      const {saveEditableArchive}=await import('./editableArchive')
      const blob=await saveEditableArchive(board,opts(c));c.signal.throwIfAborted()
      setProgress('正在保存可编辑副本…')
      const receipt=await saveCanvasFile(blob,suggestedName,c.signal,dest)
      if(activeRef.current===c)setMessage((receipt.kind==='saved'?'已写入文件：':'已生成下载：')+receipt.filename+' · '+sizeLabel(blob.size))
    }catch(e){fail(c,e)}finally{finish(c)}
  }
  return <CanvasFileDialog title={board?'保存可编辑副本':'导入画布'} eyebrow="本地文件" close={cancel}>
    <div className="cx-transfer"><div className="cx-transfer-lead"><FileArchive aria-hidden="true"/><div><strong>{EDITABLE_LABEL}</strong>
      <p>{board?`保存「${board.title}」的完整副本，之后仍可改字、展开导图、移动分组和擦除笔迹。`:`${EDITABLE_LEGACY_HINT}。先核对内容，确认后创建独立画布，不会覆盖同名画布。`}</p></div></div>
      <aside className="cx-privacy"><ShieldCheck/><span>可编辑副本含隐藏内容、折叠后代与原始素材，请谨慎分享。它独立于个人资料库备份。</span></aside>
      {board?<label className="cx-field">文件名<input aria-label="文件名" aria-describedby={previewId} value={filename} onChange={e=>setFilename(e.target.value)} disabled={!!progress} maxLength={200}/><small id={previewId}>{suggestedName}</small></label>:
        !restored&&<div className="cx-filepick"><input type="file" ref={chooser} hidden aria-label="选择 ORBIT 可编辑画布文件" accept={EDITABLE_IMPORT_ACCEPT} disabled={!!progress} onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)void inspect(f)}}/>
          <button type="button" disabled={!!progress} onClick={()=>chooser.current?.click()}><FolderOpen/>{file?'重新选择文件':'选择文件'}</button><span>{file?.name||'仅从本机读取，不会上传'}</span></div>}
      {prepared&&<div className="cx-inspection"><small>校验通过 · 格式版本 {prepared.info.formatVersion}</small><h3>{prepared.info.title}</h3>
        <dl>{[['对象',prepared.info.nodes],['连线',prepared.info.edges],['分组',prepared.info.groups],['资源',prepared.info.assets],['解包大小',sizeLabel(prepared.info.bytes)]].map(([l,n])=><div key={l}><dt>{l}</dt><dd>{n}</dd></div>)}</dl><p>格式受支持。导入后会分配新的画布及内容标识。</p></div>}
      {error&&<div className="cx-alert" role="alert">{error}{!board&&!prepared&&file&&<button onClick={()=>void inspect(file)}>重新校验</button>}</div>}
      {(message||progress)&&<p className="cx-status" role="status">{progress||message}</p>}
    </div><footer className="cx-footer"><button onClick={cancel}>{progress?'取消操作':'关闭'}</button>
      {board?<button className="cx-primary" disabled={!!progress} onClick={()=>void save()}>保存可编辑副本</button>:
      restored?<button className="cx-primary" onClick={()=>openBoard?.(restored)}>打开新画布</button>:
      <button className="cx-primary" disabled={!prepared||!!progress} onClick={()=>void restore()}>确认导入</button>}</footer>
  </CanvasFileDialog>
}
