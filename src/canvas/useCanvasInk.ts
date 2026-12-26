import { useLayoutEffect,useRef,useState } from 'react'
import { createNode,maxInkPoints,type InkBrush,type StrokeNode, type NodeChange } from './nodes'
import { createEdge } from './edges'
import { uniqueKey } from './model'
import { finalizeInk,frameInk } from './inkGeometry'
import { eraseInk,makeInkSweep } from './inkErase'
import { recognizeInk,type InkCandidate } from './inkRecognition'
import { loadInkSettings,saveInkSettings,type InkSettings } from './inkSettings'
import { createInkPainter,type InkFrame,type InkGesture } from './inkPreview'
import type { InkInput } from './inkInput'
import type { CanvasSceneController } from './useCanvasScene'
import type { CanvasView,Point,Size } from './viewport'
import type { CanvasTool } from './nodeGeometry'

type Job={gesture:InkGesture; stroke?:StrokeNode; sequence:number; ended:number}
interface Hint { shape:InkCandidate; id:string; revision:string; styleLimited:boolean }
interface Props {scene:CanvasSceneController;tool:CanvasTool;canStart:()=>boolean;onStart:()=>void;notice:(message:string)=>void}
type InkCommand=Parameters<CanvasSceneController['execute']>[0]

/** An ink operation always computes against the latest *acknowledged* scene. Only its
 * pointer samples and style are collected in advance. Failure pauses the FIFO and
 * retry reuses the original revision-checked plan rather than rebasing an old edit. */
export function useCanvasInk(props:Props){
  const [settings,setSettings]=useState(loadInkSettings)
  const [collapsed,setCollapsed]=useState(false)
  const [count,setCount]=useState(0),[localError,setLocalError]=useState('')
  const [hint,setHint]=useState<Hint|null>(null)
  const live=useRef({...props,settings}),mounted=useRef(false),canvasRef=useRef<HTMLCanvasElement>(null)
  const painter=useRef<ReturnType<typeof createInkPainter>|null>(null)
  const sceneInfo=useRef<{view:CanvasView;size:Size}>({view:{cx:0,cy:0,scale:1},size:{width:0,height:0}})
  const gesture=useRef<InkGesture|null>(null),cursor=useRef<Point|null>(null),sampleBudget=useRef(maxInkPoints),queue=useRef<Job[]>([])
  const sequence=useRef(0),writing=useRef(false),paused=useRef<'plan'|'prepare'|null>(null),penTip=useRef(false)
  const candidate=useRef<Hint|null>(null),timer=useRef<number|undefined>(undefined)
  const wake=()=>painter.current?.schedule()
  function clearHint(){++sequence.current;window.clearTimeout(timer.current);timer.current=undefined;candidate.current=null;setHint(null);wake()}
  function setting(next:InkSettings){
    if(!next.recognition)clearHint()
    live.current.settings=next;setSettings(next);saveInkSettings(next);wake()
  }
  function frame():InkFrame{
    const p=live.current,ids=new Set(queue.current.length?p.scene.nodes.map(n=>n.id):[])
    return {...sceneInfo.current,current:gesture.current,waiting:queue.current.flatMap(j=>j.stroke&&!ids.has(j.stroke.id)?[j.stroke]:[]),tool:p.tool,cursor:p.tool==='pen'||p.tool==='eraser'?cursor.current:null,settings:p.settings,candidate:candidate.current?.shape??null}
  }
  useLayoutEffect(()=>{
    mounted.current=true
    if(canvasRef.current)painter.current=createInkPainter(canvasRef.current,frame)
    return ()=>{mounted.current=false;window.clearTimeout(timer.current);painter.current?.dispose();painter.current=null;gesture.current=null;queue.current=[];cursor.current=null}
  },[])
  useLayoutEffect(()=>{
    live.current={...props,settings}
    // A shortcut or layer operation may undo/remove/lock the candidate before its buttons are used.
    const h=candidate.current
    if(h){const n=props.scene.nodes.find(n=>n.id===h.id)
      if(props.tool!=='pen'||!settings.recognition||!n||n.revision!==h.revision||n.hidden||n.locked||props.scene.groups.some(g=>g.id===n.groupId&&(g.hidden||g.locked)))clearHint()
    }
    wake()
  })
  function updateViewport(view:CanvasView,size:Size){sceneInfo.current={view,size};wake()}
  function dirty(){return !!gesture.current||queue.current.length>0}
  function serialize(){return dirty()?JSON.stringify({active:gesture.current,queued:queue.current.map(j=>({gesture:j.gesture,id:j.stroke?.id}))}):null}
  function propose(j:Job){
    if(!j.stroke||j.sequence!==sequence.current||!live.current.settings.recognition)return
    window.clearTimeout(timer.current)
    timer.current=window.setTimeout(()=>{
      const p=live.current,s=p.scene.snapshot()
      if(!mounted.current||j.sequence!==sequence.current||!p.settings.recognition||gesture.current||p.tool!=='pen'||!s||s.busy||s.error)return
      const n=s.nodes.find(n=>n.id===j.stroke!.id)
      if(n?.kind!=='stroke'||n.locked||n.hidden)return
      const shape=recognizeInk(j.gesture.points)
      if(!shape||shape.kind!=='line'&&(shape.width<24||shape.height<24))return
      candidate.current={shape,id:n.id,revision:n.revision,styleLimited:n.brush.opacity<1||n.brush.width>32||n.brush.width<.5};setHint(candidate.current);wake()
    },Math.max(0,500-(performance.now()-j.ended)))
  }
  function prepared(j:Job):InkCommand {
    const s=live.current.scene.snapshot()
    if(!s)throw Error('画布尚未加载')
    if(j.stroke)return {changes:[{before:null,after:{...j.stroke,z:s.nodes.reduce((v,n)=>Math.max(v,n.z),0)+1}}]}
    const sweep=makeInkSweep(j.gesture.points),changes:NodeChange[]=[]
    const protectedGroups=new Set((s.groups??[]).filter(g=>g.locked||g.hidden).map(g=>g.id))
    for(const n of s.nodes){
      if(n.kind!=='stroke'||n.brush.opacity===0||n.hidden||n.locked||n.groupId&&protectedGroups.has(n.groupId))continue
      const parts=eraseInk(n,sweep,j.gesture.radius,j.gesture.mode)
      if(!parts)continue
      if(!parts.length){changes.push({before:n,after:null});continue}
      // Keep original ID, style, group and layer; no false segment across the cut.
      const g=parts.length===1?parts[0]:frameInk(parts.flatMap(part=>part.paths.map(path=>path.map(p=>({x:p.x+part.x,y:p.y+part.y,p:p.p})))),n.brush)
      if(!g)throw Error('擦除后的片段超出单笔容量，请缩小本次擦除范围。')
      changes.push({before:n,after:{...n,...g}})
    }
    return {changes}
  }
  function advance(confirmed:boolean){
    const j=queue.current.shift()
    paused.current=null;setLocalError('');setCount(queue.current.length)
    if(confirmed&&j)propose(j)
    wake()
  }
  async function pump(){
    if(writing.current||paused.current||!mounted.current)return
    writing.current=true
    try{
      while(queue.current.length&&mounted.current){
        const job=queue.current[0],cmd=prepared(job)
        if(cmd.changes.length&&!await live.current.scene.execute(cmd)){
          if(!mounted.current)return
          paused.current='plan';break
        }
        if(!mounted.current)return
        advance(true)
      }
    }catch(e){
      if(mounted.current){paused.current='prepare';setLocalError(e instanceof Error?e.message:'无法准备手写操作，草稿仍在。')}
    }finally{writing.current=false}
  }
  async function retry(){
    if(!paused.current)return false
    if(writing.current||live.current.scene.snapshot()?.busy)return true
    if(paused.current==='prepare'){paused.current=null;setLocalError('');void pump();return true}
    // Retry and discard cannot both advance the same queue entry.
    writing.current=true
    try{if(await live.current.scene.retry()&&mounted.current)advance(true)}
    finally{writing.current=false}
    if(!paused.current)void pump()
    return true
  }
  function discard(){
    if(!paused.current)return false
    if(writing.current||live.current.scene.snapshot()?.busy)return true
    if(paused.current==='plan')live.current.scene.discard()
    advance(false);void pump();return true
  }
  const input:InkInput={
    finger:()=>live.current.settings.fingerDraw,
    start(point,pointerType){
      const {tool,settings:s}=live.current
      if((tool!=='pen'&&tool!=='eraser')||paused.current||!live.current.canStart())return false
      const available=131_072-queue.current.reduce((sum,j)=>sum+j.gesture.points.length,0)
      if(queue.current.length>=32||available<1){live.current.notice('已有较多手写操作等待保存，请稍候再落笔。未更改已画内容。');return false}
      sampleBudget.current=Math.min(maxInkPoints,available)
      clearHint()
      if(pointerType==='pen'&&!penTip.current){penTip.current=true;live.current.notice('已检测到手写笔。若想用手指平移，可在笔盒关闭「允许手指绘制」。')}
      const brush:InkBrush={...s.brushes[s.brush],kind:s.brush,version:1,seed:Math.floor(Math.random()*4294967296)}
      gesture.current={tool,points:[point],brush,pointerType,mode:s.eraserMode,radius:s.eraserRadius}
      cursor.current=point;setCollapsed(true);live.current.onStart();wake();return true
    },
    sample(samples,end){
      const g=gesture.current;if(!g)return
      for(const p of samples){
        const last=g.points.at(-1)!
        if(last.x===p.x&&last.y===p.y&&last.p===p.p)continue
        if(g.points.length>=sampleBudget.current){
          gesture.current=null;cursor.current=null;live.current.notice('本次手写超出可用采样上限。该手势已取消，不会保存截断的笔迹；请等待保存或分笔书写。');wake();return
        }
        g.points.push(p)
      }
      cursor.current=g.points.at(-1)!
      if(end){
        gesture.current=null
        const data:Job={gesture:g,sequence:sequence.current,ended:performance.now()}
        if(g.tool==='pen'){
          const geom=finalizeInk(g.points,g.brush,g.pointerType),board=live.current.scene.snapshot()?.board
          if(!geom||!board){live.current.notice('笔迹范围超出当前画布限制，未保存本笔。');wake();return}
          data.stroke={...geom,kind:'stroke',id:uniqueKey(),revision:uniqueKey(),boardId:board.id,z:0,brush:g.brush}
        }
        queue.current.push(data);setCount(queue.current.length);void pump()
      }
      wake()
    },
    hover(point){if(!point&&!cursor.current)return;cursor.current=point;wake()},
    cancel(){gesture.current=null;cursor.current=null;wake()},
  }
  async function accept(){
    const h=candidate.current,p=live.current,s=p.scene.snapshot()
    if(!h||!s||dirty()||s.busy||s.error)return
    const n=s.nodes.find(n=>n.id===h.id)
    clearHint()
    if(n?.kind!=='stroke'||n.revision!==h.revision||n.hidden||n.locked||s.groups?.some(g=>g.id===n.groupId&&(g.hidden||g.locked))){p.notice('原笔迹已改变，未转换。');return}
    const c=h.shape,style={stroke:n.brush.color,strokeWidth:Math.min(32,Math.max(.5,n.brush.width)),z:n.z,...(n.groupId?{groupId:n.groupId}:{})}
    if(c.kind==='line'){
      const edge={...createEdge(n.boardId,{kind:'point',...c.from},{kind:'point',...c.to}),...style,arrow:'none' as const}
      await p.scene.execute({changes:[{before:n,after:null}],edgeChanges:[{before:null,after:edge}]})
    }else{
      const shape={...createNode('shape',n.boardId,c,n.z),...style,shape:c.kind}
      await p.scene.execute({changes:[{before:n,after:null},{before:null,after:shape}]})
    }
  }
  return {input,canvasRef,settings,setting,collapsed,setCollapsed,count,localError,hint,accept,clearHint,dirty,serialize,retry,discard,updateViewport,
    active:()=>!!gesture.current,ownedWrite:()=>writing.current||!!paused.current}
}
