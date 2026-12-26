import { finalizeInk,inkPaths,type InkGeometry } from './inkGeometry'
import type { InkBrush,InkPoint,StrokeNode } from './nodes'
import type { CanvasView,Point,Size } from './viewport'
import type { InkSettings } from './inkSettings'

export interface InkGesture{
  tool:'pen'|'eraser'; points:InkPoint[]; brush:InkBrush; pointerType:string; mode:'partial'|'whole';radius:number
}
type Candidate = {kind:'line';from:Point;to:Point}|{kind:'rectangle'|'ellipse';x:number;y:number;width:number;height:number}
export interface InkFrame {
  view:CanvasView; size:Size; current:InkGesture|null; waiting:StrokeNode[]; tool:string
  cursor:Point|null; settings:InkSettings; candidate:Candidate|null
}
function addOutline(dst:Path2D,tex:Path2D,g:InkGeometry,brush:InkBrush){
  const p=inkPaths({...g,brush}),matrix=new DOMMatrix().translate(g.x,g.y)
  dst.addPath(new Path2D(p.outline),matrix)
  if(p.texture)tex.addPath(new Path2D(p.texture),matrix)
}
// Isolated, DPR-limited scratch surface for ephemeral geometry. No writes to the DOM scene or DB per sample.
export function createInkPainter(el:HTMLCanvasElement,read:()=>InkFrame){
  let scratch:HTMLCanvasElement|null=null
  let raf=0,last:InkGesture|null=null,used=0,fixed=new Path2D(),texture=new Path2D()
  function draw(){
    raf=0
    const s=read(),{width:w,height:h}=s.size
    if(w<=0||h<=0)return
    if(!s.current&&!s.waiting.length&&!s.cursor&&!s.candidate){
      // Keep idle editors (or hidden tabs) free of a viewport-sized bitmap.
      if(el.width||el.height){el.width=el.height=0}
      if(scratch){scratch.width=scratch.height=0;scratch=null}
      last=null;used=0;fixed=new Path2D();texture=new Path2D()
      return
    }
    const d=Math.min(window.devicePixelRatio||1,2,Math.sqrt(4_194_304/(w*h)),4096/w,4096/h)
    const width=Math.max(1,Math.round(w*d)),height=Math.max(1,Math.round(h*d))
    if(el.width!==width||el.height!==height){el.width=width;el.height=height}
    const c=el.getContext('2d')
    if(!c)return
    c.setTransform(1,0,0,1,0,0);c.clearRect(0,0,width,height)
    const scale=s.view.scale
    c.setTransform(scale*width/w,0,0,scale*height/h,(w/2-s.view.cx*scale)*width/w,(h/2-s.view.cy*scale)*height/h)
    function ink(path:Path2D,grain:Path2D,b:InkBrush){
      if(!c)return
      if(b.kind==='pencil'){
        // Grain and base are one isolated layer, as in the durable SVG group.
        scratch??=document.createElement('canvas')
        if(scratch.width!==width)scratch.width=width
        if(scratch.height!==height)scratch.height=height
        const t=scratch.getContext('2d')
        if(t){
          t.setTransform(1,0,0,1,0,0);t.clearRect(0,0,width,height);t.setTransform(c.getTransform())
          t.globalAlpha=1;t.fillStyle=b.color;t.fill(path);t.globalAlpha=.32;t.fillStyle='#ffffff';t.fill(grain)
          c.save();c.setTransform(1,0,0,1,0,0);c.globalAlpha=b.opacity;c.drawImage(scratch,0,0);c.restore()
          return
        }
      }
      c.fillStyle=b.color;c.globalAlpha=b.opacity;c.fill(path);c.globalAlpha=1
    }
    for(const n of s.waiting){
      const p=new Path2D(),t=new Path2D();addOutline(p,t,n,n.brush);ink(p,t,n.brush)
    }
    const cur=s.current
    if(last!==cur){last=cur;used=0;fixed=new Path2D();texture=new Path2D()}
    if(cur?.tool==='pen'){
      // Build immutable chunks just once; only the live tail is finalized each frame.
      // A single compound fill avoids dark seams in translucent highlighter ink.
      while(cur.points.length-used>385){
        const chunk=finalizeInk(cur.points.slice(used,used+385),cur.brush,cur.pointerType,false)
        if(chunk)addOutline(fixed,texture,chunk,cur.brush)
        used+=384
      }
      const p=new Path2D(fixed),grain=new Path2D(texture)
      const tail=finalizeInk(cur.points.slice(used),cur.brush,cur.pointerType,false)
      if(tail)addOutline(p,grain,tail,cur.brush)
      ink(p,grain,cur.brush)
    } else if(cur?.points.length){
      c.beginPath();cur.points.forEach((p,i)=>i?c.lineTo(p.x,p.y):c.moveTo(p.x,p.y));c.lineCap='round';c.lineJoin='round';c.strokeStyle='rgba(100,140,160,.2)';c.lineWidth=cur.radius*2;c.stroke()
    }
    const cand=s.candidate
    if(cand){
      c.save();c.strokeStyle='#238c83';c.lineWidth=2/scale;c.setLineDash([5/scale,4/scale]);c.beginPath()
      if(cand.kind==='line'){c.moveTo(cand.from.x,cand.from.y);c.lineTo(cand.to.x,cand.to.y)}
      else if(cand.kind==='rectangle')c.rect(cand.x,cand.y,cand.width,cand.height)
      else c.ellipse(cand.x+cand.width/2,cand.y+cand.height/2,cand.width/2,cand.height/2,0,0,Math.PI*2)
      c.stroke();c.restore()
    }
    if((s.tool==='pen'||s.tool==='eraser')&&s.cursor){
      const {x,y}=s.cursor,r=s.tool==='eraser'?s.settings.eraserRadius:s.settings.brushes[s.settings.brush].width/2
      c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.strokeStyle='#fff';c.lineWidth=2.5/scale;c.stroke();c.strokeStyle='#263649';c.lineWidth=1/scale;c.stroke()
      if(r*scale<5){c.beginPath();c.moveTo(x-3/scale,y);c.lineTo(x+3/scale,y);c.moveTo(x,y-3/scale);c.lineTo(x,y+3/scale);c.stroke()}
    }
  }
  return {schedule(){if(!raf)raf=requestAnimationFrame(draw)},dispose(){if(raf)cancelAnimationFrame(raf);raf=0;last=null;if(scratch){scratch.width=scratch.height=0;scratch=null}}}
}
