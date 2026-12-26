import type { Point,Size } from './viewport'
/** Clamp floating controls by actual remaining window space, not by stored
 * coordinates or assumed desktop dimensions. Keep a safe inset when possible. */
export function clampFloat(point:Point,area:Size,toolbar:Size,inset=8):Point{
  const axis=(value:number,extent:number,object:number)=>{
    const available=Math.max(0,extent-object),pad=Math.min(Math.max(0,inset),available/2)
    return Math.max(pad,Math.min(available-pad,Number.isFinite(value)?value:pad))
  }
  return {x:axis(point.x,area.width,toolbar.width),y:axis(point.y,area.height,toolbar.height)}
}
