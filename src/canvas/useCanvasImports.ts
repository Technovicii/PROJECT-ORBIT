import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { prepareCanvasImage } from './imageAssets'
import type { PreparedImage } from './imageAssets'
import type { Point } from './viewport'

type Item={file:File;anchor:Point;error?:string}
export function useCanvasImports(commit:(image:PreparedImage,anchor:Point,file:File)=>Promise<boolean>) {
  const [busy,setBusy]=useState(false)
  const [failures,setFailures]=useState<Item[]>([])
  const active=useRef<AbortController|null>(null)
  const commitRef=useRef(commit);useLayoutEffect(()=>{commitRef.current=commit})
  const errors=useRef<Item[]>([])
  const remaining=useRef<Item[]>([])
  useEffect(()=>()=>{active.current?.abort()},[])
  async function run(items:Item[]){
    if(!items.length||active.current)return
    const controller=new AbortController()
    active.current=controller;setBusy(true)
    const failed:Item[]=[]
    for(let i=0;i<items.length;i++){
      remaining.current=[...failed,...items.slice(i)]
      const item=items[i]
      if(controller.signal.aborted)return
      try {
        const image=await prepareCanvasImage(item.file,controller.signal)
        if(controller.signal.aborted)return
        if(!await commitRef.current(image,item.anchor,item.file)){
          // The scene retains the failed transaction, including that image's blob.
          // Unattempted files remain available for an explicit retry after recovery.
          failed.push(...items.slice(i+1).map(x=>({...x,error:'前一项保存失败，尚未导入'})))
          break
        }
      }catch(e){if(controller.signal.aborted)return;failed.push({...item,error:e instanceof Error?e.message:'图片读取失败'})}
    }
    if(!controller.signal.aborted){
      remaining.current=[];errors.current=[...errors.current,...failed];setFailures(errors.current)
      active.current=null;setBusy(false)
    }
  }
  function add(files:File[],anchor:Point) {
    void run(files.map((file,i)=>({file,anchor:{x:anchor.x+i*20,y:anchor.y+i*20}})))
  }
  function retry() {const items=errors.current;errors.current=[];setFailures([]);void run(items)}
  function clear() {errors.current=[];setFailures([])}
  function interrupt() {
    active.current?.abort()
    // Decoding may not be cancellable in the browser. Its result is ignored;
    // keep the actual File handles (including clipboard files) for local recovery.
    return [...remaining.current,...errors.current].map(item=>item.file)
  }
  return {busy,failures,add,retry,clear,interrupt,locked:()=>!!active.current}
}
