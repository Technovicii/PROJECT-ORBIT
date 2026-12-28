import {flushSync} from 'react-dom'
import {createContext,useContext,useEffect,useLayoutEffect,useId,useRef,useState,type ReactNode} from 'react'
import {FIELD_LIMIT,usualFunctions,otherFunctions,symbols,insertFormulaToken} from './formulaInsertion'

const Panel = createContext<{active:string|null;set:(id:string|null)=>void}|null>(null)
export function FormulaPanelProvider({children}:{children:ReactNode}){
  const [active,set]=useState<string|null>(null)
  return <Panel.Provider value={{active,set}}>{children}</Panel.Provider>
}
type RecordPoint={text:string;start:number;end:number}
const limit=64
const remember=(stack:RecordPoint[],entry:RecordPoint)=>{if(stack.at(-1)?.text!==entry.text)stack.push(entry);if(stack.length>limit)stack.shift()}
type Props={label:string;prefix:string;value:string;onChange:(s:string)=>void}
export default function FormulaField({label,prefix,value,onChange}:Props){
  const panel=useContext(Panel), id=useId(), ref=useRef<HTMLInputElement>(null),root=useRef<HTMLDivElement>(null)
  const open=panel?.active===id
  const selection=useRef<[number,number]>([0,0]), prior=useRef<RecordPoint|null>(null)
  const undo=useRef<RecordPoint[]>([]), redo=useRef<RecordPoint[]>([])
  const ime=useRef<RecordPoint|null>(null)
  const [notice,setNotice]=useState('')
  const get=():RecordPoint=>{const el=ref.current;return {text:el?.value??value,start:el?.selectionStart??selection.current[0],end:el?.selectionEnd??selection.current[1]}}
  function focusRange(start:number,end=start){
    const el=ref.current;if(!el)return
    // Focusing a different control must not collapse the last editor selection.
    selection.current=[start,end];el.focus({preventScroll:true});el.setSelectionRange(start,end)
    // Callers synchronously commit the controlled value before restoring its caret.
  }
  function navigate(direction:'undo'|'redo'){
    if(ime.current)return
    const [from,to]=direction==='undo'?[undo.current,redo.current]:[redo.current,undo.current],last=from.pop()
    if(!last)return
    remember(to,get());flushSync(()=>onChange(last.text));focusRange(last.start,last.end);setNotice('')
  }
  const nativeHistory=useRef(navigate)
  useLayoutEffect(()=>{nativeHistory.current=navigate})
  useEffect(()=>{
    const el=ref.current;if(!el)return
    const before=(ev:InputEvent)=>{
      if((ev.inputType==='historyUndo'||ev.inputType==='historyRedo')&&!ev.isComposing&&ev.cancelable){
        ev.preventDefault();nativeHistory.current(ev.inputType==='historyUndo'?'undo':'redo')
      }else prior.current={text:el.value,start:el.selectionStart??0,end:el.selectionEnd??0}
    }
    el.addEventListener('beforeinput',before);return()=>el.removeEventListener('beforeinput',before)
  },[])
  useEffect(()=>{
    if(!open)return
    const outside=(e:PointerEvent)=>{if(!root.current?.contains(e.target as Node))panel?.set(null)}
    const onFocus=(e:FocusEvent)=>{if(!root.current?.contains(e.target as Node))panel?.set(null)}
    document.addEventListener('pointerdown',outside,true);document.addEventListener('focusin',onFocus,true)
    return()=>{document.removeEventListener('pointerdown',outside,true);document.removeEventListener('focusin',onFocus,true)}
  },[open,panel])
  function insert(token:string){
    const el=ref.current;if(!el||ime.current)return
    const old=get(),next=insertFormulaToken(old.text,old.start,old.end,token)
    if(!next){setNotice('无法插入：每条表达式最多 512 个字符。');return}
    remember(undo.current,old);redo.current=[];prior.current=null;setNotice('')
    flushSync(()=>onChange(next.value));focusRange(next.caret)
  }
  const buttons=(items:readonly string[])=>items.map(token=><button type="button" key={token}
    title={token==='分数'?'插入分子与分母模板':token+' · 替换选区或插入光标处'}
    onMouseDown={e=>e.preventDefault()} onClick={()=>insert(token)}>{token}</button>)
  return <div ref={root} className="lp-entry" onKeyDown={e=>{
    if(e.key==='Escape'&&open&&!ime.current){e.preventDefault();e.stopPropagation();panel?.set(null);ref.current?.focus()}
  }}>
    <label className="lp-formula"><span>{prefix}</span>
      <input ref={ref} aria-label={label} value={value} maxLength={FIELD_LIMIT} autoCapitalize="off" autoComplete="off" spellCheck={false}
        onSelect={e=>{selection.current=[e.currentTarget.selectionStart??0,e.currentTarget.selectionEnd??0]}}
        onCompositionStart={()=>{ime.current=get()}} onCompositionEnd={e=>{
          const base=ime.current;ime.current=null;prior.current=null
          if(base&&base.text!==e.currentTarget.value){remember(undo.current,base);redo.current=[]}
        }}
        onKeyDown={e=>{
          if(e.nativeEvent.isComposing||e.keyCode===229||ime.current||e.altKey||!(e.ctrlKey||e.metaKey))return
          const key=e.key.toLowerCase();if(key==='z'||key==='y'){e.preventDefault();navigate(key==='y'||e.shiftKey?'redo':'undo')}
        }}
        onChange={e=>{const next=e.currentTarget.value
          if(!ime.current&&value!==next){const [a,b]=selection.current;const old=prior.current;remember(undo.current,old?.text===value?old:{text:value,start:a,end:b});redo.current=[]}
          prior.current=null;onChange(next);setNotice('')
        }}/>
    </label>
    <button className="lp-symbol-switch" type="button" aria-expanded={!!open} aria-controls={open?id:undefined}
      aria-label={'数学符号与函数：'+label} onMouseDown={e=>e.preventDefault()}
      onClick={()=>{if(!ime.current){panel?.set(open?null:id);ref.current?.focus({preventScroll:true})}}}>
      <span aria-hidden="true">ƒx</span> 数学符号与函数 <span aria-hidden="true">{open?'▴':'▾'}</span>
    </button>
    {open&&<section id={id} className="lp-symbol-sheet" aria-label="数学符号与函数面板">
      <div className="lp-symbol-head"><b>公式键盘</b><button type="button" onClick={()=>{panel?.set(null);ref.current?.focus()}}>收起面板</button></div>
      <small>插入光标处或替换选区</small>
      <div role="group" aria-label="常用函数" className="lp-keyset">{buttons(usualFunctions)}</div>
      <div role="group" aria-label="变量与运算" className="lp-keyset">{buttons(symbols)}</div>
      <details><summary>更多函数</summary><div role="group" aria-label="进阶函数" className="lp-keyset">{buttons(otherFunctions)}</div></details>
      {notice&&<span role="status">{notice}</span>}
    </section>}
  </div>
}
