import { Circle, CircleDot, Ellipsis, MoveUpRight, Spline, Minus, Orbit, Waypoints, Infinity as InfiniteLine } from 'lucide-react'
import { useState } from 'react'
import type { ReactNode, RefObject } from 'react'
import { geometryNames } from './usePrecisionEditor'
import type { usePrecisionEditor } from './usePrecisionEditor'
import type { GeometryNode } from './nodes'
import type { CanvasView, Point, Size } from './viewport'
import { worldToScreen } from './viewport'
import type { WorldBounds } from './nodeGeometry'
import { editGeometryPoint, geometryControlPoints, geometryPath } from './preciseGeometry'

import { rotationHandle } from './rotationHandle'
import { useRotationObstacles } from './useSelectionBarLayout'

type Kind=GeometryNode['geometryKind']
const icons:Record<Kind,ReactNode>={segment:<Minus/>,line:<InfiniteLine/>,ray:<MoveUpRight/>,circle:<Circle/>,ellipse:<Circle style={{transform:'scaleY(.68)'}}/>,arc:<Orbit/>,polyline:<Waypoints/>,bezier:<Spline/>}
export function GeometryShelf({kind,choose}:{kind:Kind;choose:(k:Kind)=>void}){
  return <div className="cp-shelf canvas-float" role="group" aria-label="几何子工具">{(Object.keys(geometryNames) as Kind[]).map(k=><button key={k} aria-label={geometryNames[k]} title={geometryNames[k]} aria-pressed={k===kind} onClick={()=>choose(k)}>{icons[k]}<span>{geometryNames[k]}</span></button>)}</div>
}
const f=(n:number)=>String(Math.round(n*100)/100)
const distance=(a:Point,b:Point)=>Math.hypot(a.x-b.x,a.y-b.y)
function geometryMeasures(n:GeometryNode){
  const p=geometryControlPoints(n),a=p[0],b=p.at(-1)!
  switch(n.geometryKind){
    case 'circle':return '半径 '+f(distance(a,b))
    case 'ellipse':return '宽 '+f(Math.abs(n.points[0].x-n.points[1].x))+' · 高 '+f(Math.abs(n.points[0].y-n.points[1].y))
    case 'arc':return '三点圆弧'
    case 'polyline':return '折线 '+p.length+' 点 · 总长 '+f(p.slice(1).reduce((v,t,i)=>v+distance(t,p[i]),0))
    case 'bezier':return '贝塞尔曲线 · 端点距离 '+f(distance(a,b))
    default:return '长度 '+f(distance(a,b))+' · 角度 '+f(Math.atan2(b.y-a.y,b.x-a.x)*180/Math.PI)+'°'
  }
}
function hint(kind:Kind,count:number){
  if(kind==='arc')return ['点击起点','点击弧上的经过点','点击终点定弧'][Math.min(2,count)]
  if(kind==='polyline')return count?'逐点添加 · 双击 / Enter 完成 · Backspace 回退':'点击折线的起点'
  if(kind==='circle')return count?'点击圆周确定半径':'点击圆心，或按住拖出半径'
  if(kind==='ellipse')return count?'点击对角完成椭圆':'点击外框一角，或按住拖出椭圆'
  if(kind==='bezier')return count?'点击终点，完成后拖动两个控制柄调整弯曲':'点击起点，或拖动至终点'
  return count?'点击方向点完成':'点击起点，或按住拖出'
}
export function PrecisionHelp({editor}:{editor:ReturnType<typeof usePrecisionEditor>}){
  const [entry,open]=useState(false),[invalid,error]=useState(''),s=editor.frame,k=editor.kind
  const o=s.points.at(-1),polar=o&&['circle','ray','segment','line'].includes(k)
  return <div className="cp-hint canvas-float"><span role="status"><CircleDot/>{geometryNames[k]} · {hint(k,s.points.length)} · Esc 取消</span>
    <button type="button" aria-label="精确输入" aria-expanded={entry} onClick={()=>open(!entry)}>精确输入</button>
    {o&&k==='polyline'&&<><button onClick={editor.previous}>退一点</button><button disabled={s.points.length<2} onClick={editor.finish}>完成折线</button></>}
    {entry&&<form className="cp-numeric" key={k+':'+s.points.length} onSubmit={e=>{
      e.preventDefault();const form=e.currentTarget,f=new FormData(form),a=Number(f.get('a')),b=Number(f.get('b'))
      if(!form.checkValidity()||!Number.isFinite(a)||!Number.isFinite(b)){error('请输入有效数值。');return}
      const x=polar?o.x+a*Math.cos(b*Math.PI/180):a,y=polar?o.y+a*Math.sin(b*Math.PI/180):b
      if(editor.numeric(x,y)){error('');form.closest('.canvas-editor')?.querySelector<HTMLElement>('.canvas-surface')?.focus({preventScroll:true})}else error('数值超出画布范围。')
    }} onKeyDown={e=>{if(!e.nativeEvent.isComposing&&e.key==='Escape'){e.preventDefault();open(false);error('');e.currentTarget.closest('.canvas-editor')?.querySelector<HTMLElement>('.canvas-surface')?.focus({preventScroll:true})}}}>
      <label>{polar?k==='circle'?'半径':'长度':'世界 X'}<input required type="number" step="any" name="a" min={polar ? .001 : -1e7} max={polar?100000:1e7} defaultValue={polar?'':s.hover?.x??0}/></label>
      <label>{polar?'方向角 (°)':'世界 Y'}<input required type="number" step="any" name="b" min={polar?-360:-1e7} max={polar?360:1e7} defaultValue={polar?0:s.hover?.y??0}/></label>
      <button type="submit">应用数值点</button><small>坐标、长度均为画布单位。数值优先于吸附。</small>{invalid&&<small role="alert">{invalid}</small>}
    </form>}
  </div>
}
export function GeometryDraft({editor,clip,scale}:{editor:ReturnType<typeof usePrecisionEditor>;clip:WorldBounds;scale:number}){
  const s=editor.frame
  if(s.active?.type==='edit'||s.active?.type==='rotate'||!s.points.length)return null
  const p=s.hover
  return <svg className="cp-world-preview" aria-hidden="true" width={1} height={1}>
    {s.preview?<path d={geometryPath(s.preview,clip)} strokeWidth={1.8/scale}/>:<polyline points={[...s.points,...p?[p]:[]].map(pt=>pt.x+','+pt.y).join(' ')} strokeDasharray={5/scale+' '+4/scale} strokeWidth={1.5/scale}/>}
    {s.points.map((pt,i)=><circle key={i} cx={pt.x} cy={pt.y} r={3/scale} strokeWidth={1/scale}/>)}
  </svg>
}
function RotationGrip({surfaceRef,bounds,size,controls}:{surfaceRef:RefObject<HTMLElement|null>;bounds:WorldBounds;size:Size;controls:Point[]}) {
  const obstacles=useRotationObstacles(surfaceRef)
  const knob=rotationHandle(bounds,size,obstacles,controls)
  if(!knob)return null
  return <>
    <svg className="cp-rotation-stem" width={size.width} height={size.height} aria-hidden="true">
      <line x1={knob.anchor.x} y1={knob.anchor.y} x2={knob.center.x} y2={knob.center.y}/>
    </svg>
    <span className="cp-knob cp-rotate" data-rotate="" role="img" title="拖动旋转 · Shift 每 15°" aria-label="拖动旋转" style={{left:knob.center.x,top:knob.center.y}}><span aria-hidden="true">↻</span></span>
  </>
}
export function PrecisionHandles({editor,selected,area,view,size,rotate,disabled,surfaceRef}:{surfaceRef:RefObject<HTMLElement|null>;editor:ReturnType<typeof usePrecisionEditor>;selected?:GeometryNode;area:WorldBounds|null;view:CanvasView;size:Size;rotate:boolean;disabled:boolean}){
  const s=editor.frame,p=s.hover&&worldToScreen(s.hover,view,size),mark=s.mark&&worldToScreen(s.mark.point,view,size)
  const tl=area&&worldToScreen({x:area.left,y:area.top},view,size),br=area&&worldToScreen({x:area.right,y:area.bottom},view,size)
  const controls=selected?geometryControlPoints(selected).map(pt=>worldToScreen(pt,view,size)):null
  return <>
    {controls&&selected?.geometryKind==='bezier'&&<svg className="cp-bezier-guides" width={size.width} height={size.height} aria-hidden="true">{[[0,1],[2,3]].map(([i,j])=>controls[i]&&controls[j]?<line key={i} x1={controls[i]!.x} y1={controls[i]!.y} x2={controls[j]!.x} y2={controls[j]!.y}/>:null)}</svg>}
    {!disabled&&controls&&controls.map((pt,i)=>pt&&<span className="cp-knob" key={i} data-node-id={selected!.id} data-geo-point={i} role="img" aria-label={'几何控制点 '+(i+1)} title={'拖动控制点 '+(i+1)+'，也可在对象属性输入坐标'} style={{left:pt.x,top:pt.y}}/>)}
    {rotate&&!disabled&&tl&&br&&<RotationGrip surfaceRef={surfaceRef} bounds={{left:tl.x,top:tl.y,right:br.x,bottom:br.y}} size={size} controls={controls?.filter((pt):pt is Point=>!!pt)??[]}/>}
    {mark&&s.mark&&<span className="cp-mark" style={{left:mark.x,top:mark.y}}>{s.mark.label}</span>}
    {p&&(s.preview||s.active?.type==='rotate')&&<span className="cp-readout" style={{left:Math.max(4,Math.min(size.width-160,p.x+14)),top:Math.max(4,Math.min(size.height-32,p.y>=40?p.y-37:p.y+22))}}>{s.preview?geometryMeasures(s.preview)+' · 画布单位':f(s.delta)+'°'}</span>}
  </>
}
export function PreciseNumber({label,value,apply,min=-10000000,max=10000000}:{label:string;value:number;apply:(n:number)=>void;min?:number;max?:number}){
  return <label className="canvas-property-field"><span>{label}</span><input aria-label={label} type="number" step="any" min={min} max={max} defaultValue={value} key={value} onBlur={e=>{const el=e.currentTarget,n=el.valueAsNumber;if(el.validity.valid&&Number.isFinite(n)&&n!==value)apply(n);else el.value=String(value)}}
    onKeyDown={e=>{if(e.nativeEvent.isComposing||e.nativeEvent.keyCode===229)return;if(e.key==='Enter'){e.preventDefault();e.currentTarget.blur()}if(e.key==='Escape'){e.preventDefault();e.currentTarget.value=String(value);e.currentTarget.blur()}}}/></label>
}
export function GeometryDimensions({node,patch}:{node:GeometryNode;patch:(n:GeometryNode)=>void}){
  const p=geometryControlPoints(node),a=p[0],b=p[1],len=distance(a,b),r=Math.atan2(b.y-a.y,b.x-a.x)
  const [msg,notice]=useState(''),[pointIndex,setPoint]=useState(0);const idx=Math.min(pointIndex,p.length-1),pt=p[idx]
  function edit(i:number,v:Point){const n=editGeometryPoint(node,i,v);if(n){notice('');patch(n)}else notice('输入将使几何退化或超出边界；保留原图。')}
  const axisWidth=Math.abs(node.points[1].x-node.points[0].x),axisHeight=Math.abs(node.points[1].y-node.points[0].y)
  const axis=(l:number,t:number)=>edit(1,{x:a.x+l*Math.cos(t),y:a.y+l*Math.sin(t)})
  return <><strong>{geometryNames[node.geometryKind]} · 画布单位</strong>
    {['line','segment','ray','circle'].includes(node.geometryKind)&&<>
      <PreciseNumber label={node.geometryKind==='circle'?'半径':'长度'} value={len} min={.001} max={100000} apply={n=>axis(n,r)}/>
      <PreciseNumber label="方向角" value={r*180/Math.PI} min={-360} max={360} apply={n=>axis(len,n*Math.PI/180)}/>
    </>}
    {node.geometryKind==='ellipse'&&<>
      <PreciseNumber label="水平轴长" value={axisWidth} min={.001} max={100000} apply={w=>{const rad=(node.rotation??0)*Math.PI/180,sign=node.points[1].x>=node.points[0].x?1:-1,d=(w-axisWidth)*sign*(node.flipX?-1:1);edit(1,{x:b.x+d*Math.cos(rad),y:b.y+d*Math.sin(rad)})}}/>
      <PreciseNumber label="垂直轴长" value={axisHeight} min={.001} max={100000} apply={h=>{const rad=(node.rotation??0)*Math.PI/180,sign=node.points[1].y>=node.points[0].y?1:-1,d=(h-axisHeight)*sign*(node.flipY?-1:1);edit(1,{x:b.x-d*Math.sin(rad),y:b.y+d*Math.cos(rad)})}}/>
    </>}
    <details><summary>控制点坐标</summary><div className="cp-coordinates"><PreciseNumber label="控制点序号" value={idx+1} min={1} max={p.length} apply={i=>setPoint(Math.round(i)-1)}/><span>共 {p.length} 点</span><PreciseNumber label={'点 '+(idx+1)+' X'} value={pt.x} apply={x=>edit(idx,{...pt,x})}/><PreciseNumber label={'点 '+(idx+1)+' Y'} value={pt.y} apply={y=>edit(idx,{...pt,y})}/></div></details>
    {msg&&<span role="status">{msg}</span>}
  </>
}
export function TransformFields({rotation,run,disabled}:{rotation:number;run:(op:{rotate?:number;flip?:'x'|'y';reset?:boolean})=>void;disabled?:boolean}){
  return <fieldset className="cp-transform" disabled={disabled}><legend>旋转与翻转</legend><PreciseNumber label="旋转角度" value={rotation} min={-3600} max={3600} apply={n=>run({rotate:n-rotation})}/><div><button onClick={()=>run({flip:'x'})}>水平翻转</button><button onClick={()=>run({flip:'y'})}>垂直翻转</button><button onClick={()=>run({reset:true})}>变换归零</button></div></fieldset>
}
export function BatchTransform({open,toggle,run,reason,rotation}:{rotation:number;open:boolean;toggle:()=>void;run:Parameters<typeof TransformFields>[0]['run'];reason:string}){
 return <div className="cp-batch canvas-float"><button onClick={toggle} aria-expanded={open}><Ellipsis/>选区变换</button>{open&&(reason?<p>{reason}</p>:<TransformFields rotation={rotation} run={run}/>)}</div>
}
