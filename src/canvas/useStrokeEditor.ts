import { useLayoutEffect,useRef,useState } from 'react'
import type { InkBrush,StrokeNode,NodeBox } from './nodes'
import type { CanvasSceneController } from './useCanvasScene'
import { editStrokeBrush,resizeStroke } from './inkEdit'
import { reframeLocal } from './nodeTransform'

export type StrokePatch=Partial<Pick<InkBrush,'color'|'width'|'opacity'|'smoothing'>>
type Session={before:StrokeNode;patch:StrokePatch;after:StrokeNode|null;ready:boolean}
export function useStrokeEditor(scene:CanvasSceneController,notice:(s:string)=>void){
  const [preview,setPreview]=useState<StrokeNode|null>(null),[equal,setEqual]=useState(true),[scaleWidth,setScaleWidth]=useState(false)
  const live=useRef<Session|null>(null),raf=useRef(0)
  function cancel(){cancelAnimationFrame(raf.current);raf.current=0;live.current=null;setPreview(null)}
  useLayoutEffect(()=>{const blur=()=>cancel();window.addEventListener('blur',blur);return()=>{window.removeEventListener('blur',blur);cancelAnimationFrame(raf.current);live.current=null}},[])
  function change(node:StrokeNode,patch:StrokePatch){
    const prior=live.current,before=prior?.before??scene.snapshot()?.nodes.find(n=>n.id===node.id)
    if(before?.kind!=='stroke'||scene.locked())return
    if(before.id!==node.id||before.revision!==node.revision){cancel();notice('笔迹已改变，未覆盖新版本。');return}
    live.current={before,patch,after:null,ready:false}
    if(!raf.current)raf.current=requestAnimationFrame(()=>{
      raf.current=0;const d=live.current;if(!d)return
      d.after=editStrokeBrush(d.before,d.patch);d.ready=true;setPreview(d.after)
    })
  }
  function write(before:StrokeNode,after:StrokeNode|null){
    if(!after){notice('笔迹参数超出可编辑范围，已保留原笔迹。');return}
    if(after===before)return
    const original=scene.snapshot()?.nodes.find(n=>n.id===before.id)
    if(scene.locked()||original?.revision!==before.revision){notice('笔迹已改变，此次调整未提交。');return}
    void scene.execute({changes:[{before,after}]})
  }
  function finish(){
    const d=live.current
    if(!d)return
    const after=d.ready?d.after:editStrokeBrush(d.before,d.patch)
    cancel();write(d.before,after)
  }
  function direct(node:StrokeNode,p:StrokePatch){change(node,p);finish()}
  function resize(node:StrokeNode,field:'width'|'height',value:number){
    const ratio=value/node[field],width=field==='width'?value:equal?node.width*ratio:node.width,height=field==='height'?value:equal?node.height*ratio:node.height
    // Numeric dimensions keep the local upper-left pivot fixed, even when the
    // original is already flipped or rotated. Grip resize keeps its opposite.
    const box:NodeBox=reframeLocal(node,{x:0,y:0,width,height})
    write(node,resizeStroke(node,box,{scaleWidth}))
  }
  return {preview,change,finish,direct,cancel,equal,setEqual,scaleWidth,setScaleWidth,resize,write,
    options:()=>({equal,scaleWidth}),dirty:()=>!!live.current,
    serialize:()=>{const d=live.current;return d?JSON.stringify({id:d.before.id,revision:d.before.revision,patch:d.patch}):null}}
}
export type StrokeEditor=ReturnType<typeof useStrokeEditor>
