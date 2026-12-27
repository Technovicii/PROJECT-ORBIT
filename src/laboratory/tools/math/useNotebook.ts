import {useEffect,useState} from 'react'
import {useToolFeedback} from '../../runtime'
import {emptyNotebook,notebookKey,readNotebook,storeNotebook,type Notebook} from './notebook'

const read=()=>{try{return {book:readNotebook(localStorage),error:''}}catch{return {book:emptyNotebook(),error:'本机计算器存储不可读；草稿和本次计算仍可用。'}}}
export function useNotebook(){
  const [state,setState]=useState(read),feedback=useToolFeedback()
  useEffect(()=>{
    const changed=(e:StorageEvent)=>{if(e.key===null||e.key===notebookKey)setState(read())}
    window.addEventListener('storage',changed);return ()=>window.removeEventListener('storage',changed)
  },[])
  async function update(operation:(b:Notebook)=>Notebook,success?:string,reset=false){
    const save=()=>{
      const result=reset?(localStorage.removeItem(notebookKey),emptyNotebook()):storeNotebook(localStorage,operation)
      setState({book:result,error:''});if(success)feedback(success);return true
    }
    try{return navigator.locks?await navigator.locks.request(notebookKey,save):save()}
    catch(error){
      const message=error instanceof Error&&error.name==='Error'?error.message:'本机存储不可用或空间不足；未将此次更改保存到本机。'
      setState(s=>({...s,error:message}));return false
    }
  }
  return {...state,update}
}
export type NotebookAccess=ReturnType<typeof useNotebook>
