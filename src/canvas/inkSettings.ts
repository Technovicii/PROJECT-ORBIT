// Tool preferences are device-local and never part of the board or its undo history.
import type { InkBrush } from './nodes'
export type BrushKind=InkBrush['kind']
export type BrushSettings=Pick<InkBrush,'width'|'color'|'opacity'|'smoothing'|'sensitivity'|'pressure'>
export interface InkSettings {
  brush:BrushKind; brushes:Record<BrushKind,BrushSettings>; recent:string[]; side:'left'|'right'
  fingerDraw:boolean; recognition:boolean; eraserMode:'whole'|'partial'; eraserRadius:number
}
export const defaultInkSettings=():InkSettings=>({
  brush:'pen',brushes:{
    pen:{width:4,color:'#2868bc',opacity:1,smoothing:.35,pressure:true,sensitivity:.55},
    pencil:{width:3,color:'#676967',opacity:.83,smoothing:.2,pressure:true,sensitivity:.5},
    highlighter:{width:24,color:'#eab308',opacity:.36,smoothing:.5,pressure:false,sensitivity:.5},
  },recent:[],side:'right',fingerDraw:true,recognition:true,eraserMode:'partial',eraserRadius:12,
})
const key='orbit.canvas.ink.preferences.v1'
const num=(x:unknown,lo:number,hi:number,fallback:number)=>typeof x==='number'&&Number.isFinite(x)?Math.min(hi,Math.max(lo,x)):fallback
const color=(s:unknown):s is string=>typeof s==='string'&&/^#[0-9a-f]{6}$/i.test(s)
const bool=(x:unknown,fallback:boolean)=>typeof x==='boolean'?x:fallback
export function loadInkSettings():InkSettings {
  const d=defaultInkSettings()
  try{
    const v=JSON.parse(localStorage.getItem(key)??'null')
    if(!v||typeof v!=='object')return d
    for(const k of ['pen','pencil','highlighter'] as const){
      const b=v.brushes?.[k],s=d.brushes[k]
      if(!b||typeof b!=='object')continue
      d.brushes[k]={color:color(b.color)?b.color:s.color,width:num(b.width,.25,128,s.width),smoothing:num(b.smoothing,0,1,s.smoothing),pressure:bool(b.pressure,s.pressure),opacity:num(b.opacity,0,1,s.opacity),sensitivity:num(b.sensitivity,0,1,s.sensitivity)}
    }
    if(v.brush==='pen'||v.brush==='pencil'||v.brush==='highlighter')d.brush=v.brush
    d.recent=Array.isArray(v.recent)?[...new Set<string>(v.recent.filter(color))].slice(0,8):[]
    d.side=v.side==='left'?'left':'right';d.eraserMode=v.eraserMode==='whole'?'whole':'partial';d.eraserRadius=num(v.eraserRadius,1,128,d.eraserRadius)
    d.fingerDraw=bool(v.fingerDraw,d.fingerDraw);d.recognition=bool(v.recognition,d.recognition)
  }catch{/* Preferences unavailable/corrupt: original work is untouched. */}
  return d
}
export function saveInkSettings(s:InkSettings){try{localStorage.setItem(key,JSON.stringify(s))}catch{/* Optional preference only. */}}
