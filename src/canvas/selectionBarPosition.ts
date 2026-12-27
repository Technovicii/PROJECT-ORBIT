import type { Size } from './viewport'

/** All values are CSS pixels relative to the canvas surface (never world or device pixels). */
export type OverlayRect = { left: number; top: number; right: number; bottom: number }
export type BarPlacement = 'above' | 'below' | 'left' | 'right' | 'dock'
type Output = { left: number; top: number; placement: BarPlacement; menuAbove: boolean; compact: boolean }
type Input = {
  bounds: OverlayRect; size: Size; bar: Size; menu?: Size
  handles: readonly OverlayRect[]; panels: readonly OverlayRect[]; rotation?: OverlayRect
}
const clearance = 8
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))
const padded = (r: OverlayRect): OverlayRect => ({
  left:r.left-clearance, right:r.right+clearance, top:r.top-clearance, bottom:r.bottom+clearance,
})
const hits = (a: OverlayRect,b: OverlayRect) =>
  a.left<b.right && a.right>b.left && a.top<b.bottom && a.bottom>b.top

export function positionSelectionBar({bounds:b,size,bar,menu,handles,panels,rotation}:Input):Output {
  const width=Math.max(bar.width,menu?menu.width+2:0)
  // Reserve the larger of the two existing menu offsets, including the border.
  const extra=menu ? menu.height+6 : 0, height=bar.height+extra
  const maxX=Math.max(0,size.width-width), maxY=Math.max(0,size.height-height)
  const mx=Math.min(clearance,maxX/2), my=Math.min(clearance,maxY/2)
  const xMin=mx,xMax=maxX-mx,yMin=my,yMax=maxY-my
  const centerX=(b.left+b.right)/2,centerY=(b.top+b.bottom)/2
  const xCenter=clamp(centerX-width/2,xMin,xMax),yCenter=clamp(centerY-height/2,yMin,yMax)
  const control=handles.map(padded), all=[...control,...panels.map(padded)]
  const compact=size.width<=420 || (b.right-b.left>=size.width-16 && b.bottom-b.top>=size.height-16)
  const box=(x:number,y:number)=>({left:x,right:x+width,top:y,bottom:y+height})
  const result=(left:number,top:number,placement:BarPlacement):Output=>{
    const menuAbove=!!menu && (placement==='above' || (placement!=='below' && top+height/2>size.height/2))
    return {left,top:top+(menuAbove?extra:0),placement,menuAbove,compact}
  }
  // Keep each ideal lane just beyond the handles on that side, including a
  // relocated rotation grip. Do not move away from unrelated HUD panels yet.
  const row=control.filter(r=>r.left<xCenter+width && r.right>xCenter)
  const col=control.filter(r=>r.top<yCenter+height && r.bottom>yCenter)
  const above=row.reduce((n,r)=>Math.min(n,r.top),b.top-clearance)-height
  const below=row.reduce((n,r)=>Math.max(n,r.bottom),b.bottom+clearance)
  const left=col.reduce((n,r)=>Math.min(n,r.left),b.left-clearance)-width
  const right=col.reduce((n,r)=>Math.max(n,r.right),b.right+clearance)
  const ideals: [number,number,BarPlacement][]=[
    [xCenter,above,'above'],[xCenter,below,'below'],[left,yCenter,'left'],[right,yCenter,'right'],
  ]
  for(const [x,y,side] of ideals){
    if(x<xMin || x>xMax || y<yMin || y>yMax)continue
    if(!all.some(r=>hits(box(x,y),r)))return result(x,y,side)
  }

  // Exhaust the usable gaps at viewport/obstacle boundaries rather than
  // assuming a fixed toolbar size or sampling a coarse grid. Every free
  // rectangle can slide vertically until it touches one of these lanes.
  function findDock(blockers:OverlayRect[]){
    // Sweep Y once. Active obstacles cover open X intervals; zero-width
    // contact with an expanded obstacle is allowed (already 8px clearance).
    // A range-cover tree avoids rescanning thousands of polyline knots at
    // every candidate row when the selected geometry fills the viewport.
    const xs=new Set([xMin,xMax,xCenter]),ys=new Set([yMin,yMax,clamp(above,yMin,yMax),clamp(below,yMin,yMax),yCenter])
    const obstacles=blockers.filter(r=>r.left<xMax+width && r.right>xMin && r.top<yMax+height && r.bottom>yMin)
    for(const r of obstacles){
      xs.add(clamp(r.left-width,xMin,xMax));xs.add(clamp(r.right,xMin,xMax))
      ys.add(clamp(r.top-height,yMin,yMax));ys.add(clamp(r.bottom,yMin,yMax))
    }
    const axis=[...xs].sort((a,b)=>a-b),index=new Map(axis.map((n,i)=>[n,i])),last=axis.length-1
    const intervals=obstacles.map(r=>({
      start:r.top-height, end:r.bottom,
      i:r.left-width<xMin?0:index.get(clamp(r.left-width,xMin,xMax))!+1,
      j:r.right>xMax?last:index.get(clamp(r.right,xMin,xMax))!-1,
    })).filter(e=>e.i<=e.j)
    const starts=[...intervals].sort((a,b)=>a.start-b.start),ends=[...intervals].sort((a,b)=>a.end-b.end)
    const cover=new Int32Array(axis.length*4+4),full=new Uint8Array(cover.length)
    function mark(i:number,j:number,delta:number,k=1,l=0,h=last){
      if(i<=l&&h<=j)cover[k]+=delta
      else{
        const m=(l+h)>>1
        if(i<=m)mark(i,j,delta,k*2,l,m)
        if(j>m)mark(i,j,delta,k*2+1,m+1,h)
      }
      full[k]=Number(cover[k]>0 || (l<h && full[k*2]===1 && full[k*2+1]===1))
    }
    function free(i:number,j:number,fromRight:boolean,k=1,l=0,h=last):number{
      if(i>h||j<l||full[k])return -1
      if(l===h)return l
      const m=(l+h)>>1
      const first=fromRight?free(i,j,true,k*2+1,m+1,h):free(i,j,false,k*2,l,m)
      return first!==-1?first:fromRight?free(i,j,true,k*2,l,m):free(i,j,false,k*2+1,m+1,h)
    }
    const center=index.get(xCenter)!
    let best:{x:number;y:number}|undefined, bestScore=Infinity, start=0,end=0
    for(const y of [...ys].sort((a,b)=>a-b)){
      while(start<starts.length && starts[start].start<y){const e=starts[start++];mark(e.i,e.j,1)}
      while(end<ends.length && ends[end].end<=y){const e=ends[end++];mark(e.i,e.j,-1)}
      if(full[1])continue
      for(const i of [free(0,center,true),free(center,last,false),free(0,last,false),free(0,last,true)]){
        if(i===-1)continue
        const x=axis[i],r=box(x,y)
        const overlap=Math.max(0,Math.min(r.right,b.right)-Math.max(x,b.left))
          *Math.max(0,Math.min(r.bottom,b.bottom)-Math.max(y,b.top))
        const score=overlap*4+Math.hypot(x-xCenter,y-clamp(above,yMin,yMax))
        if(score<bestScore){bestScore=score;best={x,y}}
      }
    }
    return best
  }
  const dock=findDock(all)??(panels.length?findDock(control):undefined)??(rotation?findDock([padded(rotation)]):undefined)
  // Degenerate viewports cannot fit any collision-free rectangle.
  return result(dock?.x??xMin,dock?.y??yMax,'dock')
}
