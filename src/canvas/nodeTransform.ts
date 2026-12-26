import type { NodeBox } from './nodes.ts'
import type { Point } from './viewport.ts'

/** Angles are clockwise in canvas space; flips act in local axes first. A box
 * remains intrinsic, independent of its current orientation and viewport. */
export interface Orientation { rotation?:number; flipX?:boolean; flipY?:boolean }
export type TransformBox = NodeBox & Orientation
export type Matrix2D = [number,number,number,number,number,number]
export const hasTransform=(n:Orientation)=>!!(n.rotation||n.flipX||n.flipY)
export const normalizeAngle=(deg:number)=>((deg+180)%360+360)%360-180
const trig=(v:number)=>Math.abs(v)<1e-14?0:Math.abs(1-Math.abs(v))<1e-14?Math.sign(v):v
export function nodeMatrix(n:TransformBox):Matrix2D{
  if(!hasTransform(n))return [1,0,0,1,n.x,n.y]
  const theta=(n.rotation??0)*Math.PI/180,cs=trig(Math.cos(theta)),sn=trig(Math.sin(theta))
  const fx=n.flipX?-1:1,fy=n.flipY?-1:1, a=cs*fx,b=sn*fx,c=-sn*fy,d=cs*fy
  const w=n.width/2,h=n.height/2
  return [a,b,c,d,n.x+w-a*w-c*h,n.y+h-b*w-d*h]
}
export function localToWorld(n:TransformBox,p:Point):Point{
  const [a,b,c,d,e,f]=nodeMatrix(n);return {x:a*p.x+c*p.y+e,y:b*p.x+d*p.y+f}
}
export function worldToLocal(n:TransformBox,p:Point):Point{
  const [a,b,c,d,e,f]=nodeMatrix(n)
  return {x:a*(p.x-e)+b*(p.y-f),y:c*(p.x-e)+d*(p.y-f)}
}
export function nodeCssTransform(n:Orientation){
  return hasTransform(n)?'rotate('+(n.rotation??0)+'deg) scale('+(n.flipX?-1:1)+','+(n.flipY?-1:1)+')':undefined
}
export function boxCorners(n:TransformBox):Point[]{
  return [{x:0,y:0},{x:n.width,y:0},{x:n.width,y:n.height},{x:0,y:n.height}].map(p=>localToWorld(n,p))
}
export function worldBox(n:TransformBox){
  if(!hasTransform(n))return {left:n.x,top:n.y,right:n.x+n.width,bottom:n.y+n.height}
  const [a,b,c,d]=nodeMatrix(n),w=n.width/2,h=n.height/2,dx=Math.abs(a)*w+Math.abs(c)*h,dy=Math.abs(b)*w+Math.abs(d)*h
  return {left:n.x+w-dx,top:n.y+h-dy,right:n.x+w+dx,bottom:n.y+h+dy}
}
/** Same material point (i.e. the visual center of the target region in old
 * local coordinates) remains fixed when the intrinsic box is reframed. */
export function reframeLocal(n:TransformBox,local:NodeBox):NodeBox {
  const c=localToWorld(n,{x:local.x+local.width/2,y:local.y+local.height/2})
  return {x:c.x-local.width/2,y:c.y-local.height/2,width:local.width,height:local.height}
}
