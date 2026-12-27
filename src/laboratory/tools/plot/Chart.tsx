import {useEffect,useMemo,useRef,type PointerEvent as PE,type RefObject} from 'react'
import {numberText,screen,world,type Curve,type PlotResult,type Point,type View} from './model'
import {ticks} from './view'
export type Palette={bg:string;grid:string;axis:string;ink:string}
type Props={svgRef:RefObject<SVGSVGElement|null>;view:View;curves:Curve[];result?:PlotResult;ready:boolean;cursor:Point|null;onCursor:(p:Point|null)=>void;
  move:(a:Point,b:Point,factor:number)=>void;release:()=>void;palette:Palette;polarPoint:Point|null}
function pathFor(parts:Point[][],v:View){return parts.map(points=>points.map((p,i)=>{
  const [x,y]=screen(p,v);return (i?'L':'M')+Math.min(1e6,Math.max(-1e6,x)).toFixed(2)+' '+Math.min(1e6,Math.max(-1e6,y)).toFixed(2)
}).join('')).join('')}
const pin=(x:number,lo:number,hi:number)=>Math.min(hi,Math.max(lo,x))
export default function Chart({svgRef,view:v,curves,result,ready,cursor,onCursor,move,release,palette:c,polarPoint}:Props){
  const pressed=useRef(new Map<number,Point>()),latest=useRef(move)
  useEffect(()=>{latest.current=move},[move])
  useEffect(()=>{
    const el=svgRef.current;if(!el)return
    const wheel=(e:WheelEvent)=>{e.preventDefault();const b=el.getBoundingClientRect(),p:Point=[(e.clientX-b.left)*el.viewBox.baseVal.width/b.width,(e.clientY-b.top)*el.viewBox.baseVal.height/b.height];latest.current(p,p,Math.exp(pin(e.deltaY*(e.deltaMode===1?16:1),-350,350)*.002))}
    el.addEventListener('wheel',wheel,{passive:false});return()=>el.removeEventListener('wheel',wheel)
  },[svgRef])
  function pos(e:PE<SVGSVGElement>):Point{const b=e.currentTarget.getBoundingClientRect();return [(e.clientX-b.left)*v.width/b.width,(e.clientY-b.top)*v.height/b.height]}
  function center(ps:Point[]):Point{return ps.length>1?[(ps[0][0]+ps[1][0])/2,(ps[0][1]+ps[1][1])/2]:ps[0]}
  function drag(e:PE<SVGSVGElement>){
    const next=pos(e),p=pressed.current
    if(!p.has(e.pointerId)){onCursor(world(next,v));return}
    const old=Array.from(p.values());p.set(e.pointerId,next);const now=Array.from(p.values())
    const distance=(a:Point[])=>Math.hypot(a[0][0]-a[1][0],a[0][1]-a[1][1])
    move(center(old),center(now),now.length>1?Math.max(3,distance(old))/Math.max(3,distance(now)):1)
    onCursor(null)
  }
  function end(e:PE<SVGSVGElement>){pressed.current.delete(e.pointerId);if(!pressed.current.size)release()}
  const tx=ticks(v.left,v.right,v.width),ty=ticks(v.bottom,v.top,v.height),[ox,oy]=screen([0,0],v)
  const pointer=cursor&&screen(cursor,v),polar=polarPoint&&screen(polarPoint,v)
  const paths=useMemo(()=>result?.rows.map(row=>{const cv=curves.find(x=>x.id===row.id);return cv&&cv.visible&&!row.error?<path key={row.id} data-curve={row.id} stroke={cv.color} strokeDasharray={cv.dash?'7 4':undefined} d={pathFor(row.paths,v)}/>:null}),[result,curves,v])
  return <svg ref={svgRef} className="lp-chart" aria-label="函数绘图区" role="img" tabIndex={0} data-ready={ready}
    viewBox={'0 0 '+v.width+' '+v.height} style={{height:v.height}} fontFamily="system-ui, sans-serif"
    onPointerDown={e=>{if((e.pointerType==='mouse'&&e.button!==0)||pressed.current.size>=2)return;e.currentTarget.setPointerCapture(e.pointerId);pressed.current.set(e.pointerId,pos(e));onCursor(world(pos(e),v))}}
    onPointerMove={drag} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end} onPointerLeave={()=>{if(!pressed.current.size)onCursor(null)}}
    onKeyDown={e=>{const mid:Point=[v.width/2,v.height/2];const keys:Record<string,Point>={ArrowLeft:[35,0],ArrowRight:[-35,0],ArrowUp:[0,35],ArrowDown:[0,-35]};if(keys[e.key]){e.preventDefault();move([0,0],keys[e.key],1)}else if(e.key==='+'||e.key==='='||e.key==='-'){e.preventDefault();move(mid,mid,e.key==='-'?1.2:1/1.2)}}}>
    <rect width={v.width} height={v.height} fill={c.bg}/>
    <g data-layer="grid" stroke={c.grid} strokeWidth="1">{tx.map(x=><path key={x} d={'M'+screen([x,0],v)[0]+' 0v'+v.height}/>)}{ty.map(y=><path key={y} d={'M0 '+screen([0,y],v)[1]+'h'+v.width}/>)}</g>
    <g data-layer="axes" fill={c.axis} fontSize="10">
      {ox>=0&&ox<=v.width&&<path stroke={c.axis} d={'M'+ox+' 0v'+v.height}/>}
      {oy>=0&&oy<=v.height&&<path stroke={c.axis} d={'M0 '+oy+'h'+v.width}/>}
      {tx.filter(x=>x!==0).map(x=><text key={x} x={pin(screen([x,0],v)[0]+3,2,v.width-36)} y={pin(oy+13,13,v.height-5)}>{numberText(x)}</text>)}
      {ty.filter(y=>y!==0).map(y=><text key={y} x={pin(ox+4,4,v.width-36)} y={pin(screen([0,y],v)[1]-3,12,v.height-4)}>{numberText(y)}</text>)}
      {ox>=0&&oy>=0&&ox<=v.width&&oy<=v.height&&<><circle cx={ox} cy={oy} r={2}/><text x={ox+4} y={oy+13}>0</text></>}
      <text x={v.width-12} y={pin(oy-5,12,v.height-5)}>x</text><text x={pin(ox-14,2,v.width-12)} y={13}>y</text>
    </g>
    <g data-layer="curves" fill="none" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">{paths}</g>
    <g data-layer="intersections">{result?.roots.map(([x,y])=>{const [px,py]=screen([x,y],v);return <circle key={x} cx={px} cy={py} r={4} stroke={c.ink} fill={c.bg}><title>{numberText(x)+', '+numberText(y)}</title></circle>})}</g>
    <g data-layer="cursor" pointerEvents="none">{polar&&<circle cx={polar[0]} cy={polar[1]} r="4" stroke={c.ink} fill={c.bg}/>}
    {pointer&&<path d={'M0 '+pointer[1]+'h'+v.width+'M'+pointer[0]+' 0v'+v.height} stroke={c.axis} strokeDasharray="3 5" fill="none"/>}</g>
  </svg>
}
