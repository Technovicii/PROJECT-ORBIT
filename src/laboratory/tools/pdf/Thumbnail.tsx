import {useEffect,useRef,useState} from 'react'
import type {PageRef,Source} from './model'
import {ThumbnailSession} from './reader'
export function Thumbnail({source,page,session}:{source:Source;page:PageRef;session:ThumbnailSession}){
 const ref=useRef<HTMLCanvasElement>(null),[error,setError]=useState(false)
 useEffect(()=>{
  const controller=new AbortController(),canvas=ref.current!
  let started=false
  const paint=()=>{if(started)return;started=true;setError(false)
   void session.paint(source,page,canvas,controller.signal).catch(()=>{if(!controller.signal.aborted)setError(true)})}
  const observer=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting)){observer.disconnect();paint()}},{rootMargin:'160px'})
  observer.observe(canvas)
  return()=>{observer.disconnect();controller.abort();canvas.width=1;canvas.height=1}
 },[source,page,session])
 return <><canvas ref={ref} aria-hidden="true" width={1} height={1}/>{error&&<small>缩略图不可用</small>}</>
}
