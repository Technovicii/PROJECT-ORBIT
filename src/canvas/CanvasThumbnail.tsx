import { useEffect, useRef, useState } from 'react'
import { Frame } from 'lucide-react'
import type { Board } from './model'
import { renderBoardThumbnail } from './thumbnail'
import './canvasThumbnail.css'

type Task = { signal: AbortSignal; run: () => Promise<Blob>; finish: (value: Blob | undefined) => void }
const queue: Task[] = []
let running = 0
function drain() {
  while (running < 2 && queue.length) {
    const task=queue.shift()!
    if (task.signal.aborted) {task.finish(undefined);continue}
    running++
    void task.run().then(task.finish,()=>task.finish(undefined)).finally(()=>{running--;drain()})
  }
}
function schedule(signal: AbortSignal, run: () => Promise<Blob>) {
  return new Promise<Blob | undefined>(finish => {
    if(signal.aborted){finish(undefined);return}
    const task={signal,run,finish}
    queue.push(task)
    signal.addEventListener('abort',()=>{
      const index=queue.indexOf(task)
      if(index>=0){queue.splice(index,1);finish(undefined)}
    },{once:true})
    drain()
  })
}
export function CanvasThumbnail({ board }: { board: Board }) {
  const element=useRef<HTMLDivElement>(null)
  const current=useRef(board)
  const [visible,setVisible]=useState(typeof IntersectionObserver==='undefined')
  const [result,setResult]=useState<{key:string;url?:string;failed?:boolean}|null>(null)
  // Lifecycle/content revisions protect the actual service; the object identity
  // returned by a reactive list can change for unrelated rows.
  const key=board.id+':'+board.revision
  useEffect(()=>{current.current=board},[board])
  useEffect(()=>{
    const target=element.current
    if(!target||typeof IntersectionObserver==='undefined')return
    const observer=new IntersectionObserver(entries=>{
      if(entries[0]){
        const shown=entries[0].isIntersecting
        if(!shown)setResult(null)
        setVisible(shown)
      }
    },{rootMargin:'64px'})
    observer.observe(target)
    return ()=>observer.disconnect()
  },[])
  useEffect(()=>{
    if(!visible)return
    const controller=new AbortController()
    let url:string|undefined
    const snapshot=current.current
    void schedule(controller.signal,()=>renderBoardThumbnail(snapshot,controller.signal)).then(blob=>{
      if(controller.signal.aborted)return
      if(blob){url=URL.createObjectURL(blob);setResult({key,url})}
      else setResult({key,failed:true})
    })
    return ()=>{controller.abort();if(url)URL.revokeObjectURL(url)}
  },[key,visible])
  const value=visible&&result?.key===key?result:null
  return <div className="canvas-board-thumbnail" ref={element}
    data-thumbnail-state={value?.url?'ready':value?.failed?'unavailable':visible?'pending':'idle'} aria-hidden="true">
    {value?.url?<img alt="" src={value.url} draggable={false} onError={()=>{URL.revokeObjectURL(value.url!);setResult({key,failed:true})}}/>:<Frame/>}
  </div>
}
