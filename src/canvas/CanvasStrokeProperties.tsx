import {useEffect,useRef} from 'react'
import { CanvasPalette } from './CanvasPalette'
import { PreciseNumber } from './CanvasPrecisionTools'
import type { StrokeNode } from './nodes'
import { strokeArtId } from './inkDom'
import { nodeMatrix, worldBox } from './nodeTransform'
import type { StrokeEditor } from './useStrokeEditor'
const wheelKeys=new Set(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End','PageUp','PageDown'])
function StrokeSwatch({node}:{node:StrokeNode}){
  const box=worldBox(node),w=box.right-box.left,h=box.bottom-box.top,pad=Math.max(1,Math.max(w,h)*.035)
  return <div className="cs-stroke-swatch"><span>当前笔迹</span><svg role="img" aria-label="当前笔迹实时预览" viewBox={`${box.left-pad} ${box.top-pad} ${w+2*pad} ${h+2*pad}`}>
    <use href={'#'+strokeArtId(node)} transform={'matrix('+nodeMatrix(node).join(' ')+')'}/>
  </svg></div>
}
export function CanvasStrokeProperties({node,editor}:{node:StrokeNode;editor:StrokeEditor}){
  // Closing the inspector, switching selection or leaving the board cancels
  // unfinished sliders rather than turning a UI dismissal into a write.
  const abandoned=useRef(false),pointer=useRef(false)
  const {cancel}=editor
  useEffect(()=>{
    const suspend=()=>{abandoned.current=true;pointer.current=false;cancel()}
    window.addEventListener('blur',suspend)
    return ()=>{window.removeEventListener('blur',suspend);cancel()}
    // The cancellation callback uses stable refs and React's stable state setter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[node.id])
  const sliders=[
    ['width','笔迹粗细',.25,128,.25],['opacity','笔迹透明度',0,1,.01],['smoothing','笔迹平滑度',0,1,.01],
  ] as const
  return <div className="cs-stroke-properties" role="group" aria-label="已有笔迹属性">
    <StrokeSwatch node={node}/><div className="ca-title">笔迹外观</div><CanvasPalette label="笔迹颜色" color={node.brush.color} opacity={node.brush.opacity} onChange={(color,opacity)=>editor.direct(node,{color,opacity})}/>
    {sliders.map(([field,label,min,max,step])=><label key={field} className="cs-stroke-range"><span>{label}</span><input aria-label={label} type="range" min={min} max={max} step={step} value={node.brush[field]}
      onChange={e=>{if(!abandoned.current)editor.change(node,{[field]:e.currentTarget.valueAsNumber})}}
      onPointerDown={e=>{pointer.current=true;abandoned.current=false;try{e.currentTarget.setPointerCapture(e.pointerId)}catch{/* Keyboard or detached element. */}}}
      onPointerUp={()=>{pointer.current=false;if(abandoned.current)editor.cancel();else editor.finish()}}
      onPointerCancel={()=>{pointer.current=false;abandoned.current=true;editor.cancel()}}
      onLostPointerCapture={()=>{if(pointer.current){pointer.current=false;abandoned.current=true;editor.cancel()}}}
      onBlur={()=>{if(pointer.current){abandoned.current=true;editor.cancel()}else editor.finish()}}
      onKeyDown={e=>{if(e.nativeEvent.isComposing||e.nativeEvent.keyCode===229)return
        if(!pointer.current&&wheelKeys.has(e.key))abandoned.current=false
        if(e.key==='Escape'){e.preventDefault();e.stopPropagation();abandoned.current=true;editor.cancel()}}}
      onKeyUp={e=>{if(!abandoned.current&&!e.nativeEvent.isComposing&&wheelKeys.has(e.key))editor.finish()}}/>
      <output>{field==='width'?Number(node.brush.width.toFixed(3)):Math.round(node.brush[field]*100)+'%'}</output></label>)}
    <small>拖动滑块可预览，松开后保存一次。平滑从基准点列重新计算；局部擦除的断口不会连接。</small>
    <div className="ca-title">缩放笔迹</div><div className="ca-toggles" role="radiogroup" aria-label="笔迹缩放方式">
      <label><input type="radio" checked={editor.equal} onChange={()=>editor.setEqual(true)}/>等比缩放</label><label><input type="radio" checked={!editor.equal} onChange={()=>editor.setEqual(false)}/>自由缩放</label></div>
    <label className="ca-toggles"><input type="checkbox" checked={editor.scaleWidth} onChange={e=>editor.setScaleWidth(e.target.checked)}/>同步缩放笔宽</label>
    <PreciseNumber label="笔迹宽度" min={.25} max={100000} value={node.width} apply={w=>editor.resize(node,'width',w)}/><PreciseNumber label="笔迹高度" min={.25} max={100000} value={node.height} apply={h=>editor.resize(node,'height',h)}/>
    <small>可拖选框角点调整大小；自由缩放时按 Shift 临时保持比例。默认保持笔宽。</small>
  </div>
}
