import { useEffect, useMemo, useRef, useState } from 'react'
import { createSceneSession, type SceneState } from './commands'
import { loadScene, canvasErrorMessage } from './storage'
import type { Board } from './model'
import type { CanvasAsset, CanvasNode } from './nodes'
import type { CanvasEdge, EdgeChange } from './edges'
import type { CanvasGroup, GroupChange } from './groups'
import { customMindAppearance } from './outline'
import { fitMindNode, mindInsert, mindEdit } from './mindmap'
import { loadTextDraft, saveTextDraft, clearTextDraft, type TextDraft } from './textDraft'
import type { TextEdit } from './CanvasElements'

type Change={before:CanvasNode|null;after:CanvasNode|null}
type Command={changes:Change[];assets?:CanvasAsset[];sourceFile?:File;edgeChanges?:EdgeChange[];groupChanges?:GroupChange[]}
function asEditable(node:CanvasNode):node is TextEdit['node'] { return 'text' in node }
function mergeChanges<T extends {id:string}>(nodes:readonly T[],changes:{before:T|null;after:T|null}[]) {
  const map=new Map(nodes.map(n=>[n.id,n]))
  for(const c of changes) {if(c.after)map.set(c.after.id,c.after);else if(c.before)map.delete(c.before.id)}
  return [...map.values()]
}
export function useCanvasScene(board:Board, onExpired: (reason: string, draft?: TextDraft) => void) {
  const retired=useRef(false)
  const service=useRef<ReturnType<typeof createSceneSession>|null>(null)
  const [state,setState]=useState<SceneState|null>(null)
  const currentState=useRef<SceneState|null>(null)
  function updateState(value:SceneState|null){currentState.current=value;setState(value)}
  const [readError,setReadError]=useState('')
  const [draftWarning,setDraftWarning]=useState('')
  const [selected,setSelected]=useState<string|null>(null)
  const [selectedEdge,setSelectedEdge]=useState<string|null>(null)
  const [edit,setEdit]=useState<TextEdit|null>(null)
  const editRef=useRef<TextEdit|null>(null)
  const [pending,setPending]=useState<Command|null>(null)
  const pendingRef=useRef<Command|null>(null)
  const committedEdit=useRef(false)
  const draftTimer=useRef<number|undefined>(undefined)
  const draftDeadline=useRef<number|undefined>(undefined)
  const [draftBusy,setDraftBusy]=useState(false)
  const [attempt,retryLoad]=useState(0)
  function putEdit(value:TextEdit|null) {editRef.current=value; setEdit(value)}
  function clearTimers(){window.clearTimeout(draftTimer.current);window.clearTimeout(draftDeadline.current);draftTimer.current=undefined;draftDeadline.current=undefined}
  function flushDraft() {
    clearTimers()
    const d=editRef.current
    if(!d||retired.current)return
    try {saveTextDraft(board.id,{boardId:board.id,lifecycle:board.lifecycle,node:{...d.node,height:d.height},text:d.text,baseRevision:d.baseRevision,boardRevision:d.boardRevision});setDraftWarning('');setDraftBusy(false)}
    catch(e){setDraftWarning(canvasErrorMessage(e));setDraftBusy(false)}
  }
  function forgetDraft() {
    clearTimers()
    try{clearTextDraft(board.id);setDraftWarning('')}
    catch(e){setDraftWarning(canvasErrorMessage(e))}
    setDraftBusy(false)
  }
  useEffect(()=>{
    let live=true
    loadScene(board.id).then(scene=>{
      if(!live||retired.current)return
      if(scene.board.deletedAt!==undefined||scene.board.lifecycle!==board.lifecycle){
        onExpired('已移入回收站、恢复或失效，请从列表重新打开');return
      }
      const s=createSceneSession(scene, value=>{if(live)updateState(value)})
      service.current=s;updateState(s.snapshot());setReadError('')
      try{
        const d=loadTextDraft(board.id)
        if(d&&asEditable(d.node)){
          if(d.lifecycle!==board.lifecycle){
            onExpired('在旧正文草稿产生后已被移除或恢复，不能自动提交旧草稿', d);return
          }
          const actual=scene.nodes.find(n=>n.id===d.node.id)
          if((d.baseRevision===null&&!actual)||(actual&&actual.revision===d.baseRevision&&asEditable(actual))){
            putEdit({node:d.node,text:d.text,height:d.node.height,isNew:d.baseRevision===null,baseRevision:d.baseRevision,boardRevision:d.boardRevision});setSelected(d.node.id)
            setDraftWarning('已恢复本标签页未提交的正文草稿，请完成或取消。')
          }else{
            putEdit({node:d.node,text:d.text,height:d.node.height,isNew:d.baseRevision===null,baseRevision:d.baseRevision,boardRevision:d.boardRevision})
            setSelected(d.node.id);setDraftWarning('草稿的原对象已在其他页面修改。请复制所需文字后取消，再重新编辑原对象。')
          }
        }
      }catch(e){setDraftWarning(canvasErrorMessage(e))}
    }).catch(e=>{if(live)setReadError(canvasErrorMessage(e))})
    const hidden=()=>{if(document.hidden)flushDraft()}
    window.addEventListener('pagehide',flushDraft);document.addEventListener('visibilitychange',hidden)
    return()=>{live=false;service.current?.dispose();service.current=null;currentState.current=null;clearTimers();window.removeEventListener('pagehide',flushDraft);document.removeEventListener('visibilitychange',hidden)}
    // This editor is keyed by board.id. Read only on initial open or an explicit reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[board.id,attempt])
  function snapshot(){return currentState.current}
  function locked(){const s=snapshot();return retired.current||!s||s.busy||!!s.error}
  function begin(node:CanvasNode,isNew=false) {
    if(!asEditable(node)||locked()||editRef.current)return
    const d={node,text:node.text,height:node.height,isNew,baseRevision:isNew?null:node.revision,boardRevision:snapshot()?.board.revision}
    putEdit(d);setSelected(node.id);flushDraft()
  }
  function changeText(text:string,height:number) {
    const old=editRef.current
    if(!old||retired.current)return
    // Notes grow without clipping; plain text may shrink as text is shortened.
    const h=old.node.kind==='shape'?old.node.height:Math.min(100000,Math.max(old.node.kind==='note'?old.node.height:30,height))
    if(old.node.kind==='mind'&&customMindAppearance(old.node)){
      try{
        const fitted=fitMindNode({...old.node,text})
        putEdit({...old,node:fitted,text,height:fitted.height})
      }catch(e){
        // Keep every typed character available for copying/correction. Do not
        // replace the previous valid geometry with a failed layout preview.
        putEdit({...old,text});setDraftWarning(canvasErrorMessage(e)+' 正文草稿仍保留。')
      }
    }else putEdit({...old,text,height:h})
    setDraftBusy(true)
    window.clearTimeout(draftTimer.current);draftTimer.current=window.setTimeout(flushDraft,300)
    draftDeadline.current??=window.setTimeout(flushDraft,1500)
  }
  function finishEdit() {putEdit(null);forgetDraft();committedEdit.current=false}
  async function execute(cmd:Command,fromEdit=false) {
    if(locked())return false
    pendingRef.current=cmd;setPending(cmd);committedEdit.current=fromEdit
    const active=service.current!
    const ok=await active.execute(cmd)
    if(retired.current||service.current!==active)return false
    if(ok){pendingRef.current=null;setPending(null);if(fromEdit)finishEdit()}
    return ok
  }
  async function retry() {
    const active=service.current
    const ok=await active?.retry()
    if(retired.current||service.current!==active)return false
    if(ok){pendingRef.current=null;setPending(null);if(committedEdit.current)finishEdit()}
    return !!ok
  }
  function cancelEdit() {
    if(snapshot()?.busy)return
    if(committedEdit.current&&snapshot()?.error){service.current?.discard();pendingRef.current=null;setPending(null)}
    if(editRef.current?.isNew)setSelected(null)
    finishEdit()
  }
  async function commitEdit() {
    const d=editRef.current
    if(!d||locked())return false
    const n=snapshot()?.nodes.find(n=>n.id===d.node.id)
    if((d.baseRevision===null&&n)||(d.baseRevision!==null&&n?.revision!==d.baseRevision)){
      setDraftWarning('对象已改变，草稿不能覆盖新版本。请复制草稿正文后取消。');return false
    }
    if(d.isNew&&(d.node.kind==='text'||d.node.kind==='mind')&&!d.text.trim()){cancelEdit();return true}
    if(d.isNew&&d.node.kind==='mind'&&d.boardRevision&&d.boardRevision!==snapshot()?.board.revision){
      setDraftWarning('导图结构已改变，草稿不能覆盖新版本。请复制正文后取消，再选择新位置。');return false
    }
    const result={...d.node,text:d.text,height:d.height}
    if(n&&'text' in n&&n.text===result.text&&n.height===result.height){finishEdit();return true}
    flushDraft()
    if(result.kind==='mind'){
      try {
        const all=snapshot()?.nodes??[]
        const changes=d.isNew?mindInsert(all,result):mindEdit(all,result)
        if(!changes.length){finishEdit();return true}
        return execute({changes},true)
      }catch(e){setDraftWarning(canvasErrorMessage(e));return false}
    }
    return execute({changes:[{before:n??null,after:result}]},true)
  }
  function discard(){
    if(snapshot()?.busy)return
    service.current?.discard();pendingRef.current=null;setPending(null);committedEdit.current=false
  }
  function reload(){
    if(retired.current||snapshot()?.busy||editRef.current)return
    discard();setSelected(null);setSelectedEdge(null);updateState(null);retryLoad(x=>x+1)
  }
  function adoptBoard(next:Board){service.current?.adoptBoard(next)}
  function interrupt() {
    // Snapshot the freshest input, not the last React render. Do not leave a
    // pending timer, history service or completion callback able to write.
    flushDraft()
    retired.current=true;clearTimers();service.current?.dispose();service.current=null
    return {edit:editRef.current,pending:pendingRef.current,unfinished:!!currentState.current?.busy||!!currentState.current?.error}
  }
  const nodes=useMemo(()=>{
    const result=state?mergeChanges(state.nodes,pending?.changes??[]):[]
    if(edit){
      const node={...edit.node,text:edit.text,height:edit.height}
      const i=result.findIndex(n=>n.id===node.id)
      if(i<0)result.push(node)
      else {
        const current=result[i]
        // A recovered stale mind text draft must not visually resurrect an old
        // parent or position. Retain current topology and show only the draft text.
        result[i]=node.kind==='mind'&&current.kind==='mind'&&current.revision!==edit.baseRevision
          ? {...current,text:edit.text,height:edit.height}:node
      }
    }
    return result
  },[state,pending,edit])
  const edges=useMemo(()=>{
    const all=state?mergeChanges<CanvasEdge>(state.edges,pending?.edgeChanges??[]):[]
    const ids=new Set(nodes.map(n=>n.id))
    return all.filter(e=>(e.from.kind==='point'||ids.has(e.from.nodeId))&&(e.to.kind==='point'||ids.has(e.to.nodeId)))
  },[state,pending,nodes])
  const groups=useMemo(()=>state?mergeChanges<CanvasGroup>(state.groups,pending?.groupChanges??[]):[],[state,pending])
  return {snapshot,state,nodes,edges,groups,selectedEdge,setSelectedEdge,pendingAssets:pending?.assets,selected,setSelected,edit,draftWarning,draftBusy,readError,reload,discard,execute,retry,
    interrupt,undo:()=>service.current?.undo(),redo:()=>service.current?.redo(),adoptBoard,locked,begin,changeText,cancelEdit,commitEdit,flushDraft,
    hasUnsaved:()=>!!editRef.current||!!pendingRef.current||!!snapshot()?.busy||!!snapshot()?.error}
}
export type CanvasSceneController=ReturnType<typeof useCanvasScene>
