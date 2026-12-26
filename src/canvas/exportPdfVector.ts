import type { DrawInstruction, ExportScene } from './exportScene.ts'
import type { PdfPage } from './exportPdfPlan.ts'
import type { WorldBounds } from './nodeGeometry.ts'
const num=(x:number)=>{if(!Number.isFinite(x))throw Error('无效 PDF 路径');return String(Math.round(x*100000)/100000)}
type Point={x:number;y:number}
const token=/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g
const pt=(p:Point)=>num(p.x)+' '+num(p.y)
const distance=(a:Point,b:Point)=>Math.hypot(a.x-b.x,a.y-b.y)
function arc(from:Point,to:Point,rx:number,ry:number,angle:number,large:boolean,sweep:boolean):string[]{
  rx=Math.abs(rx);ry=Math.abs(ry)
  if(!rx||!ry)return [pt(to)+' l']
  if(distance(from,to)<1e-10)return []
  const phi=angle*Math.PI/180,co=Math.cos(phi),si=Math.sin(phi)
  const x=(from.x-to.x)/2,y=(from.y-to.y)/2,xp=co*x+si*y,yp=-si*x+co*y
  const scale=xp*xp/(rx*rx)+yp*yp/(ry*ry)
  if(scale>1){const f=Math.sqrt(scale);rx*=f;ry*=f}
  const rxx=rx*rx,ryy=ry*ry,den=rxx*yp*yp+ryy*xp*xp
  const sign=large===sweep?-1:1,k=den?sign*Math.sqrt(Math.max(0,(rxx*ryy-den)/den)):0
  const cxp=k*rx*yp/ry,cyp=-k*ry*xp/rx
  const cx=co*cxp-si*cyp+(from.x+to.x)/2,cy=si*cxp+co*cyp+(from.y+to.y)/2
  const ux=(xp-cxp)/rx,uy=(yp-cyp)/ry,vx=(-xp-cxp)/rx,vy=(-yp-cyp)/ry
  let start=Math.atan2(uy,ux),delta=Math.atan2(ux*vy-uy*vx,ux*vx+uy*vy)
  if(!sweep&&delta>0)delta-=Math.PI*2;if(sweep&&delta<0)delta+=Math.PI*2
  const count=Math.max(1,Math.ceil(Math.abs(delta)/(Math.PI/2))),step=delta/count
  const pos=(t:number)=>({x:cx+co*rx*Math.cos(t)-si*ry*Math.sin(t),y:cy+si*rx*Math.cos(t)+co*ry*Math.sin(t)})
  const deriv=(t:number)=>({x:-co*rx*Math.sin(t)-si*ry*Math.cos(t),y:-si*rx*Math.sin(t)+co*ry*Math.cos(t)})
  const out:string[]=[]
  for(let i=0;i<count;i++){const end=start+step,s=pos(start),e=i===count-1?to:pos(end),a=deriv(start),b=deriv(end),f=4/3*Math.tan(step/4)
    out.push(pt({x:s.x+f*a.x,y:s.y+f*a.y})+' '+pt({x:e.x-f*b.x,y:e.y-f*b.y})+' '+pt(e)+' c');start=end}
  return out
}
/** Convert the limited internally generated SVG path language into cubic PDF
 * commands. On an unknown command the caller uses the privacy-safe raster
 * route for the entire page; user SVG is never parsed or executed. */
export function pdfPath(d:string):string{
  const t=d.match(token)??[],out:string[]=[]
  if(t.length>750_000)throw Error('矢量路径超过安全预算')
  let i=0,cmd='',p:Point={x:0,y:0},begin=p
  const next=()=>{const n=Number(t[i++]);if(!Number.isFinite(n))throw Error('无效 PDF 路径');return n}
  while(i<t.length){
    if(/^[a-zA-Z]$/.test(t[i]))cmd=t[i++]
    if(!cmd)throw Error('无效 PDF 路径')
    const rel=cmd===cmd.toLowerCase(),kind=cmd.toUpperCase()
    const point=()=>{const x=next(),y=next();return {x:x+(rel?p.x:0),y:y+(rel?p.y:0)}}
    if(kind==='M'){p=point();begin=p;out.push(pt(p)+' m');cmd=rel?'l':'L'}
    else if(kind==='L'){p=point();out.push(pt(p)+' l')}
    else if(kind==='H'){p={x:next()+(rel?p.x:0),y:p.y};out.push(pt(p)+' l')}
    else if(kind==='V'){p={x:p.x,y:next()+(rel?p.y:0)};out.push(pt(p)+' l')}
    else if(kind==='C'){const a=point(),b=point(),c=point();out.push(pt(a)+' '+pt(b)+' '+pt(c)+' c');p=c}
    else if(kind==='Q'){const a=point(),b=point();out.push(pt({x:p.x+2/3*(a.x-p.x),y:p.y+2/3*(a.y-p.y)})+' '+pt({x:b.x+2/3*(a.x-b.x),y:b.y+2/3*(a.y-b.y)})+' '+pt(b)+' c');p=b}
    else if(kind==='A'){const rx=next(),ry=next(),r=next(),large=next(),sweep=next(),end=point();if(![0,1].includes(large)||![0,1].includes(sweep))throw Error('无效 SVG 弧标志');out.push(...arc(p,end,rx,ry,r,!!large,!!sweep));p=end}
    else if(kind==='Z'){out.push('h');p=begin;cmd=''}
    else throw Error('未支持的内部路径')
  }
  return out.join('\n')
}
const within=(a:WorldBounds,b:WorldBounds)=>a.left>=b.left&&a.top>=b.top&&a.right<=b.right&&a.bottom<=b.bottom
const intersects=(a:WorldBounds,b:WorldBounds)=>a.left<=b.right&&a.top<=b.bottom&&a.right>=b.left&&a.bottom>=b.top
const rgb=(c:string)=>{if(!/^#[\da-f]{6}$/i.test(c))throw Error('无效绘制颜色');return [1,3,5].map(i=>num(parseInt(c.slice(i,i+2),16)/255)).join(' ')}
function opPdf(op:DrawInstruction):string{
  const transform=op.transform?op.transform.map(num).join(' ')+' cm\n':''
  if(op.kind==='ink'){
    if(op.opacity!==1||op.texture)throw Error('需要栅格化透明笔迹')
    return 'q\n'+transform+'1 0 0 1 '+num(op.x)+' '+num(op.y)+' cm\n'+rgb(op.fill)+' rg\n'+pdfPath(op.d)+'\nf\nQ\n'
  }
  if(op.kind!=='path'||(op.opacity??1)!==1||(op.fillOpacity??1)!==1||(op.strokeOpacity??1)!==1||(op.batchOpacity??1)!==1)throw Error('需要栅格化字形、图片或透明路径')
  const fill=op.fill!=='none'&&op.fill!=='transparent',stroke=!!op.stroke&&op.stroke!=='none'&&op.stroke!=='transparent'&&!!op.lineWidth
  let style='1 J 1 j\n'
  if(fill)style+=rgb(op.fill)+' rg\n'
  if(stroke){style+=rgb(op.stroke!)+' RG\n'+num(op.lineWidth!)+' w\n';if(op.dash)style+='['+num(3*op.lineWidth!)+' '+num(2*op.lineWidth!)+'] 0 d\n'}
  return 'q\n'+transform+style+pdfPath(op.d)+'\n'+(fill&&stroke?'B':fill?'f':stroke?'S':'n')+'\nQ\n'
}
/** Privacy-sensitive fallback: a vector path is serialized ONLY if its entire
 * ink bounds are inside the original scope and this particular PDF page.
 * Never place unclipped source geometry/text/images behind a PDF clip mask. */
export function vectorPdfPage(scene:ExportScene,page:PdfPage,background?:string|null,grid?:boolean):string|null{
  if(grid)return null
  const ops=scene.commands.filter(op=>intersects(op.bounds,page.bounds))
  if(ops.length>10000||ops.reduce((n,op)=>n+(op.kind==='path'||op.kind==='ink'?op.d.length:0),0)>350_000||ops.some(op=>!within(op.bounds,page.bounds)||!within(op.bounds,scene.bounds)||op.kind==='image'||op.kind==='text'||op.kind==='ink'&&(op.opacity!==1||!!op.texture)))return null
  const b=page.bounds,sx=page.widthPt/(b.right-b.left),sy=page.heightPt/(b.bottom-b.top)
  try{
    let path='q\n'+num(sx)+' 0 0 '+num(-sy)+' '+num(page.xPt-b.left*sx)+' '+num(page.yPt+page.heightPt+b.top*sy)+' cm\n'
    if(background)path+=rgb(background)+' rg\n'+[b.left,b.top,b.right-b.left,b.bottom-b.top].map(num).join(' ')+' re f\n'
    for(const op of ops){path+=opPdf(op);if(path.length>8*1024*1024)return null}
    return path+'Q\n'
  }catch{return null}
}
