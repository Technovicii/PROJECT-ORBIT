import { useLayoutEffect, useRef, useState } from 'react'
import type { CanvasNode, GeometryNode } from './nodes'
import type { WorldBounds } from './nodeGeometry'
import type { SelectionIndex, SelectionKey } from './selectionGeometry'
import type { Point } from './viewport'
import { createGeometry, editGeometryPoint, geometryControlPoints } from './preciseGeometry'
import { precisionSnap } from './preciseSnap'
import { transformSelection, transformPivot } from './selectionTransform'
import type { SceneMutation } from './storage'

type Kind=GeometryNode['geometryKind']
export const geometryNames:Record<Kind,string>={segment:'线段',line:'直线',ray:'射线',circle:'正圆',ellipse:'椭圆',arc:'圆弧',polyline:'折线',bezier:'贝塞尔曲线'}
type Mark={id:string;point:Point;label:string}
type Session={type:'draw';start:Point;initial:number}|{type:'edit';node:GeometryNode;index:number;start:Point}|{type:'rotate';index:SelectionIndex;keys:SelectionKey[];pivot:Point;angle:number;start:Point}
type Draft={points:Point[];hover:Point|null;mark:Mark|undefined;active:Session|null;delta:number;preview:GeometryNode|null;transform:SceneMutation|null}
const blank=():Draft=>({points:[],hover:null,mark:undefined,active:null,delta:0,preview:null,transform:null})
type Host={boardId:string;nextZ():number;state():{nodes:readonly CanvasNode[];index:SelectionIndex;keys:SelectionKey[];area:WorldBounds|null;smart:boolean;geometry:boolean};allowed():boolean;notice(text:string):void;add(node:GeometryNode):void;apply(m:SceneMutation):void}
export interface PrecisionInput {
  start(e:PointerEvent,world:Point,scale:number):boolean
  move(e:PointerEvent,world:Point,scale:number,end:boolean):void
  hover(e:PointerEvent,world:Point,scale:number):void
  cancel():void
  doubleClick():boolean
}
const mid=(a:Point,b:Point,t:number)=>({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t})
const dist=(a:Point,b:Point)=>Math.hypot(a.x-b.x,a.y-b.y)
const angle=(a:Point,b:Point)=>Math.atan2(b.y-a.y,b.x-a.x)*180/Math.PI
const normal=(v:number)=>((v+540)%360)-180
export function usePrecisionEditor(host:Host){
  const [kind,setKind]=useState<Kind>(()=>{try{const v=localStorage.getItem('orbit.canvas.precise-tool');if(v&&Object.hasOwn(geometryNames,v))return v as Kind}catch{/* optional */}return 'segment'})
  const kindRef=useRef<Kind>(kind)
  const [open,setOpen]=useState(false)
  const d=useRef<Draft>(blank()), raf=useRef(0),[frame,setFrame]=useState<Draft>(blank)
  const current=useRef(host)
  useLayoutEffect(()=>{current.current=host})
  useLayoutEffect(()=>()=>cancelAnimationFrame(raf.current),[])
  function notify(){if(!raf.current)raf.current=requestAnimationFrame(()=>{raf.current=0;setFrame({...d.current})})}
  function clear(){d.current=blank();notify()}
  function choose(k:Kind){clear();kindRef.current=k;setKind(k);setOpen(false);try{localStorage.setItem('orbit.canvas.precise-tool',k)}catch{/* optional */}}
  function create(pts:Point[]){const h=current.current, k=kindRef.current;return createGeometry(k,k==='bezier'&&pts.length===2?[pts[0],mid(pts[0],pts[1],1/3),mid(pts[0],pts[1],2/3),pts[1]]:pts,h.boardId,h.nextZ())}
  function snap(p:Point,e:PointerEvent,scale:number,origin?:Point,exclude?:string){
    const h=current.current,s=h.state()
    if(e.shiftKey&&origin&&s.geometry&&kindRef.current==='ellipse'){
      const dx=p.x-origin.x,dy=p.y-origin.y,side=Math.max(Math.abs(dx),Math.abs(dy));p={x:origin.x+(dx<0?-side:side),y:origin.y+(dy<0?-side:side)}
    }
    const v=precisionSnap(p,s.nodes,scale,{origin,shift:e.shiftKey,alt:e.altKey,enabled:s.smart,previous:d.current.mark?.id,exclude})
    d.current.mark=v.mark;return v.point
  }
  function draft(p:Point){const s=d.current;s.hover=p;s.preview=s.points.length?create([...s.points,p]):null;notify()}
  function finish(){
    const s=d.current, h=current.current
    const n=create(s.points)
    if(!n){h.notice(kindRef.current==='arc'?'圆弧需要三个不重合且不共线的点，请重新选择终点。':'请指定不同的有效位置。');return false}
    clear();h.add(n);return true
  }
  function append(p:Point,scale:number){
    const s=d.current,k=kindRef.current,prev=s.points.at(-1)
    // Browser dblclick is emitted after the second up. Do not append that endpoint twice.
    if(prev&&dist(prev,p)*scale<.75){if(k!=='polyline')current.current.notice('两点不能重合，请重新定位。');return}
    s.points=[...s.points,p]
    if(k==='polyline'&&s.points.length>=4096){finish();return}
    const total=k==='arc'?3:k==='polyline'?Infinity:2
    if(s.points.length>=total){if(!finish()){s.points=s.points.slice(0,-1);s.preview=null}}
    else {s.preview=null;s.hover=p}
    notify()
  }
  const input:PrecisionInput={
    start(e,w,scale){
      const h=current.current,s=h.state();if(!h.allowed())return false
      const el=e.target instanceof Element?e.target.closest<HTMLElement>('[data-geo-point],[data-rotate]'):null
      if(!s.geometry&&!el)return false
      const f=d.current
      if(el?.hasAttribute('data-rotate')){
        if(!s.area||s.keys.length===0)return false
        const pivot=transformPivot(s.index,s.keys);if(!pivot)return false
        f.active={type:'rotate',start:w,pivot,angle:angle(pivot,w),keys:[...s.keys],index:s.index}
      } else if(el?.hasAttribute('data-geo-point')){
        const node=s.index.nodeMap.get(el.dataset.nodeId??''),i=Number(el.dataset.geoPoint)
        if(node?.kind!=='geometry'||!s.index.editableNodeIds.has(node.id)||!Number.isInteger(i))return false
        f.active={type:'edit',start:w,node,index:i}
      }else if(s.geometry){
        const start=snap(w,e,scale,f.points.at(-1));f.active={type:'draw',start,initial:f.points.length}
        if(!f.points.length){f.points=[start];f.hover=start}
      }else return false
      setOpen(false);notify();return true
    },
    move(e,w,scale,end){
      const h=current.current,s=d.current,a=s.active;if(!a)return
      if(!h.allowed()){clear();return}
      if(a.type==='draw'){
        const p=snap(w,e,scale,s.points.at(-1));draft(p)
        if(end){s.active=null;if(a.initial>0||dist(a.start,w)*scale>=3)append(p,scale)}
      } else if(a.type==='edit'){
        const pts=geometryControlPoints(a.node),origin=pts[a.index===0?1:0]
        const p=snap(w,e,scale,origin,a.node.id)
        s.preview=editGeometryPoint(a.node,a.index,p);s.hover=p
        if(end){const next=s.preview;clear();if(dist(w,a.start)*scale<.25)return
          if(next)h.apply({changes:[{before:a.node,after:next}]});else h.notice('控制点重合、共线或超出范围，未修改对象。')}
      }else{
        const raw=normal(angle(a.pivot,w)-a.angle),delta=e.shiftKey?Math.round(raw/15)*15:raw
        const plan=transformSelection(a.index,a.keys,{rotate:delta})
        s.delta=delta;s.transform=plan.mutation??null;s.hover=w
        if(end){clear();if(plan.reason)h.notice(plan.reason);else if(plan.mutation&&Math.abs(delta)>1e-6)h.apply(plan.mutation)}
      }
      notify()
    },
    hover(e,w,scale){if(current.current.state().geometry&&d.current.points.length&&!d.current.active)draft(snap(w,e,scale,d.current.points.at(-1)))},
    cancel:clear,
    doubleClick(){if(!current.current.state().geometry||kindRef.current!=='polyline')return false;if(d.current.points.length>1)finish();return true},
  }
  function keyboard(e:KeyboardEvent){const s=d.current
    if(!current.current.state().geometry||e.isComposing||e.keyCode===229)return false
    if(e.key==='Escape'&&s.points.length){clear();return true}
    if(kindRef.current==='polyline'&&e.key==='Backspace'){s.points=s.points.slice(0,-1);s.preview=null;s.hover=null;notify();return true}
    if(kindRef.current==='polyline'&&e.key==='Enter'){if(s.points.length>1)finish();else current.current.notice('折线至少需要两个点。');return true}
    return false
  }
  function numeric(x:number,y:number){
    if(!current.current.allowed()||!current.current.state().geometry||![x,y].every(v=>Number.isFinite(v)&&Math.abs(v)<=1e7))return false
    d.current.mark=undefined;append({x,y},1e6);return true
  }
  function previous(){const s=d.current;s.points=s.points.slice(0,-1);s.preview=null;s.hover=null;notify()}
  function serialize(){const s=d.current;return s.points.length||s.active?JSON.stringify({kind:kindRef.current,points:s.points,hover:s.hover,preview:s.preview,transform:s.transform}):null}
  return {serialize,numeric,previous,finish,kind,choose,open,setOpen,frame,input,keyboard,cancel:clear,dirty:()=>!!d.current.points.length||!!d.current.active}
}
