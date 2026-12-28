import {useState} from 'react'
import {draftKey,readDraft,saveDraft,type PlaneDraft} from './planeDraft'
export default function DraftControls({draft,restore,changed}:{draft:PlaneDraft;restore:(d:PlaneDraft)=>void;changed:boolean}){
  const [message,setMessage]=useState('')
  function perform(op:'save'|'restore'|'forget'){
    try{
      if(op==='save'){
        if(sessionStorage.getItem(draftKey(draft.mode))!==null&&!window.confirm('用当前曲线替换此模式先前暂存的草稿？'))return
        saveDraft(draft);setMessage('已暂存在本标签页。刷新后重新打开此模式，点击恢复。')
      }else if(op==='restore'){
        const saved=readDraft(draft.mode)
        if(changed&&!window.confirm('恢复暂存草稿将替换此模式当前的曲线和参数，是否继续？'))return
        restore(saved)
        sessionStorage.removeItem(draftKey(draft.mode));setMessage('曲线已恢复，暂存副本已移除。')
      }else{
        sessionStorage.removeItem(draftKey(draft.mode));setMessage('已移除本模式的暂存副本，当前曲线不变。')
      }
    }catch(e){setMessage(e instanceof Error&&!(e instanceof DOMException)?e.message:'浏览器禁止或无法使用临时存储，当前曲线不变。')}
  }
  return <details className="lp-draft"><summary>刷新恢复</summary>
    <p>默认不保存公式。只有点“暂存”才将当前模式的原文、样式、参数和角度单位放入本标签页的临时存储；刷新后可手动恢复一次。不包含其他工具。</p>
    <div className="lp-actions"><button type="button" onClick={()=>perform('save')}>暂存当前曲线草稿</button>
      <button type="button" onClick={()=>perform('restore')}>恢复暂存草稿</button>
      <button type="button" onClick={()=>perform('forget')}>删除暂存草稿</button></div>
    {message&&<small role="status">{message}</small>}
  </details>
}
