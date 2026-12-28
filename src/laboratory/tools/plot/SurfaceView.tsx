import {useCallback,useEffect,useRef,useState,type PointerEvent as PE} from 'react'
import {HOME3,moveCamera,paintSurface,type Layer3} from './surfacePaint'
import type {Box} from './surfaceMesh'

type XY=[number,number]
type Props={box:Box;layers:Layer3[];ready:boolean;stopped:boolean;error:boolean;invalidRange:boolean;stop:()=>void;resume:()=>void}
export default function SurfaceView({box,layers,ready,stopped,error,invalidRange,stop,resume}:Props) {
  const canvas=useRef<HTMLCanvasElement>(null),pointers=useRef(new Map<number,XY>())
  const [cam,setCam]=useState(HOME3),[quick,setQuick]=useState(false),[mode,setMode]=useState<'rotate'|'pan'>('rotate')
  const [axes,setAxes]=useState(true),[grid,setGrid]=useState(true),[supported,setSupported]=useState(true)
  const timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined)
  const [revision,refresh]=useState(0)
  const gesture=useCallback((dx=0,dy=0,px=0,py=0,factor=1)=>{
    clearTimeout(timer.current);setQuick(true)
    setCam(c=>moveCamera(c,dx,dy,px,py,factor))
    timer.current=setTimeout(()=>{setQuick(false)},130)
  },[])
  useEffect(()=>{
    const el=canvas.current;if(!el)return
    const wheel=(e:WheelEvent)=>{e.preventDefault();gesture(0,0,0,0,Math.exp(-Math.max(-250,Math.min(250,e.deltaY*(e.deltaMode===1?16:1)))*.002))}
    el.addEventListener('wheel',wheel,{passive:false})
    const resize=new ResizeObserver(()=>refresh(i=>i+1)),theme=new MutationObserver(()=>refresh(i=>i+1))
    resize.observe(el);theme.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']})
    return()=>{el.removeEventListener('wheel',wheel);resize.disconnect();theme.disconnect();clearTimeout(timer.current)}
  },[gesture])
  useEffect(()=>{
    const el=canvas.current;if(!el)return
    el.dataset.ready='false'
    const id=requestAnimationFrame(()=>{
      const ok=paintSurface(el,box,cam,layers,axes,grid,quick,document.documentElement.dataset.theme==='dark')
      setSupported(ok);el.dataset.ready=String(ready&&ok&&!quick)
    });return()=>cancelAnimationFrame(id)
  },[layers,box,cam,quick,axes,grid,revision,ready])
  const pos=(e:PE<HTMLCanvasElement>):XY=>[e.clientX,e.clientY]
  function drag(e:PE<HTMLCanvasElement>){
    const pts=pointers.current;if(!pts.has(e.pointerId))return
    const old=[...pts.values()];pts.set(e.pointerId,pos(e));const fresh=[...pts.values()]
    const el=e.currentTarget,dx=fresh[0][0]-old[0][0],dy=fresh[0][1]-old[0][1]
    if(fresh.length===2){
      const d=(ps:XY[])=>Math.max(2,Math.hypot(ps[1][0]-ps[0][0],ps[1][1]-ps[0][1]))
      gesture(0,0,(dx+fresh[1][0]-old[1][0])/(2*el.clientWidth),(dy+fresh[1][1]-old[1][1])/(2*el.clientHeight),d(fresh)/d(old))
    }else if(mode==='pan'||e.shiftKey)gesture(0,0,dx/el.clientWidth,dy/el.clientHeight)
    else gesture(dx*.009,dy*.008)
  }
  function end(e:PE<HTMLCanvasElement>){pointers.current.delete(e.pointerId);if(!pointers.current.size){clearTimeout(timer.current);setQuick(false)}}
  function reset(){clearTimeout(timer.current);setQuick(false);setCam(HOME3)}
  const tris=layers.reduce((n,l)=>n+(quick?l.mesh.fast:l.mesh.fine).triangles.length/9,0)
  return <section className="s3-stage lp-stage" aria-label="曲面观察">
    <div className="s3-head"><b>三维绘图区</b><small>{quick?'交互预览':'静态网格'} · {tris} 个三角形</small></div>
    <canvas ref={canvas} className="s3-canvas" role="img" aria-label="三维曲面绘图区" tabIndex={0}
      data-triangles={tris} data-camera={JSON.stringify(cam)} data-quality={quick?'quick':'fine'}
      onPointerDown={e=>{if((e.pointerType==='mouse'&&e.button!==0)||pointers.current.size>=2)return;e.currentTarget.setPointerCapture(e.pointerId);pointers.current.set(e.pointerId,pos(e))}}
      onPointerMove={drag} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
      onKeyDown={e=>{
        const turns:Record<string,XY>={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}
        if(turns[e.key]){e.preventDefault();const [x,y]=turns[e.key];if(e.shiftKey)gesture(0,0,x*.055,y*.055);else gesture(x*.13,y*.11)}
        else if(['+','=','-'].includes(e.key)){e.preventDefault();gesture(0,0,0,0,e.key==='-'?.83:1.2)}
        else if(e.key==='Home'){e.preventDefault();reset()}
      }}>当前浏览器不能显示 Canvas 三维预览。</canvas>
    {!supported&&<span role="alert">当前浏览器无法绘制曲面，请使用支持 Canvas 2D 的浏览器。</span>}
    <div className="lp-actions s3-controls">
      <select aria-label="三维拖动方式" value={mode} onChange={e=>setMode(e.target.value as typeof mode)}><option value="rotate">拖动旋转</option><option value="pan">拖动平移</option></select>
      <button aria-label="放大三维视图" onClick={()=>gesture(0,0,0,0,1.2)}>＋</button><button aria-label="缩小三维视图" onClick={()=>gesture(0,0,0,0,1/1.2)}>−</button><button onClick={reset}>重置三维视角</button>
      <label><input type="checkbox" aria-label="三维坐标轴" checked={axes} onChange={e=>setAxes(e.target.checked)}/>坐标轴</label>
      <label><input type="checkbox" aria-label="三维网格" checked={grid} onChange={e=>setGrid(e.target.checked)}/>网格</label>
    </div>
    <small>单指／鼠标拖动观察，Shift 拖动平移；滚轮或双指缩放。聚焦绘图区后可用方向键、Shift + 方向键、+ / − 和 Home。</small>
    <div className="s3-status"><span role="status">{invalidRange?'空间范围无效，已暂停采样。':stopped?'曲面计算已取消。':!ready?'正在生成曲面网格…':error?'部分曲面未完成，请检查对应行。':'曲面视图已更新。'}</span>
    {stopped||error?<button onClick={resume}>重新计算曲面</button>:<button onClick={stop} disabled={invalidRange}>取消曲面计算</button>}</div>
    <small>曲面叠加预览，不提供精确交线。数值采样可能漏掉过小、相切或剧烈变化的分支。</small>
  </section>
}
