import type {Point,View} from './model'
export type Camera={x:number;y:number;sx:number;sy:number}
export const home:Camera={x:0,y:1,sx:12,sy:10}
export function cameraView(c:Camera,w:number,h:number,equal:boolean):View{
  const sy=equal?c.sx*h/w:c.sy
  return {left:c.x-c.sx/2,right:c.x+c.sx/2,bottom:c.y-sy/2,top:c.y+sy/2,width:w,height:h}
}
export function transform(c:Camera,v:View,a:Point,b:Point,factor:number):Camera{
  const f=Math.min(Math.min(1e8/c.sx,1e8/(v.top-v.bottom)),Math.max(Math.max(1e-7/c.sx,1e-7/(v.top-v.bottom)),factor))
  const sx=c.sx*f,sy=(v.top-v.bottom)*f
  const x=v.left+a[0]*c.sx/v.width-(b[0]/v.width-.5)*sx
  const y=v.top-a[1]*(v.top-v.bottom)/v.height+(.5-b[1]/v.height)*(-sy)
  return {x:Math.max(-1e9,Math.min(1e9,x)),y:Math.max(-1e9,Math.min(1e9,y)),sx,sy}
}
export function ticks(min:number,max:number,pixels:number){
  const target=(max-min)/Math.max(2,pixels/72),base=10**Math.floor(Math.log10(target)),r=target/base
  const step=(r>5?10:r>2?5:r>1?2:1)*base,first=Math.ceil(min/step)
  return Array.from({length:Math.min(80,Math.max(0,Math.floor(max/step)-first+1))},(_,i)=>(first+i)*step)
}
