import { useEffect,useRef } from 'react'
export const fileError = (e:unknown) => e instanceof Error ? (e.name === 'AbortError' ? '已取消，可重新尝试。' : e.message) : '操作未完成，请重试。'
export const sizeLabel = (n:number) => n < 1024 ? n+' B' : n < 1048576 ? (n/1024).toFixed(1)+' KiB' : (n/1048576).toFixed(1)+' MiB'

export function useFileOperation(){
  const active=useRef<AbortController|null>(null)
  useEffect(()=>{
    const protect=(e:BeforeUnloadEvent)=>{if(active.current){e.preventDefault();e.returnValue=true}}
    window.addEventListener('beforeunload',protect)
    return()=>{window.removeEventListener('beforeunload',protect);active.current?.abort();active.current=null}
  },[])
  return active
}
