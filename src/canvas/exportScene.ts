import { geometryPath, geometryControlPoints,clipLinear } from './preciseGeometry.ts'
import { nodeMatrix,hasTransform,type Matrix2D } from './nodeTransform.ts'
import type { CanvasNode,GeometryNode } from './nodes.ts'
import { orderNodes } from './nodes.ts'
import { orderEdges,type CanvasEdge } from './edges.ts'
import type { CanvasGroup } from './groups.ts'
import type { WorldBounds } from './nodeGeometry.ts'
import { bounds } from './nodeGeometry.ts'
import { sceneVisibility,type SelectionKey } from './selectionGeometry.ts'
import { boxesIntersect,growBounds,unionBounds } from './selectionHit.ts'
import { edgeGeometry,treeCurve } from './edgeGeometry.ts'
import { mindTreeLines } from './mindmap.ts'
import { inkPaths,inkRadius } from './inkGeometry.ts'
import { wrapText,metrics,truncateLabel } from './exportText.ts'
import { customMindAppearance,mindTextFrame,outlinePath,outlineDetails } from './outline.ts'
import type { Point } from './viewport.ts'

export type ExportSnapshot = {nodes:readonly CanvasNode[];edges:readonly CanvasEdge[];groups:readonly CanvasGroup[]}
export type ExportScope = {kind:'whole';extensionMargin?:number} | {kind:'selection';keys:readonly SelectionKey[];extensionMargin?:number} | {kind:'region';bounds:WorldBounds}
type Shape = {kind:'path';d:string;fill:string;stroke?:string;lineWidth?:number;dash?:boolean;opacity?:number;fillOpacity?:number;strokeOpacity?:number}
type Ink = {kind:'ink';x:number;y:number;d:string;texture:string;fill:string;opacity:number}
type Text = {kind:'text';x:number;y:number;value:string;size:number;weight:number;fill:string;opacity?:number;clip?:Readonly<WorldBounds>}
type Image = {kind:'image';assetId:string;imageBounds?:Readonly<WorldBounds>}
export type DrawInstruction=Readonly<(Shape|Ink|Text|Image)&{bounds:Readonly<WorldBounds>;transform?:Readonly<Matrix2D>;batchId?:number;batchOpacity?:number}>
export interface ExportScene { readonly bounds:Readonly<WorldBounds>; readonly commands:readonly DrawInstruction[]; readonly region:boolean; readonly extensionClip?:Readonly<WorldBounds> }
const none='none'
const problem=()=>new Error('画布内容过于复杂，请缩小选区或分次导出。')
export const validExportBounds=(b:WorldBounds)=>[b.left,b.top,b.right,b.bottom].every(Number.isFinite)&&b.right>b.left&&b.bottom>b.top
export const within=(a:WorldBounds,b:WorldBounds)=>a.left>=b.left&&a.top>=b.top&&a.right<=b.right&&a.bottom<=b.bottom
const frame=(x:number,y:number,w:number,h:number):WorldBounds=>({left:x,top:y,right:x+w,bottom:y+h})
const point=(p:Point)=>frame(p.x,p.y,0,0)
const pts=(...p:Point[])=>p.map(point).reduce(unionBounds)
const xy=(p:Point)=>p.x+' '+p.y
const ellipse=(x:number,y:number,w:number,h:number)=>'M '+x+' '+(y+h/2)+' a '+w/2+' '+h/2+' 0 1 0 '+w+' 0 a '+w/2+' '+h/2+' 0 1 0 '+(-w)+' 0 Z'
function rect(x:number,y:number,w:number,h:number,r=0){
  r=Math.min(r,w/2,h/2)
  if(!r)return 'M '+x+' '+y+' h '+w+' v '+h+' h '+(-w)+' Z'
  return 'M '+(x+r)+' '+y+' h '+(w-2*r)+' q '+r+' 0 '+r+' '+r+' v '+(h-2*r)+' q 0 '+r+' '+(-r)+' '+r+' h '+(2*r-w)+' q '+(-r)+' 0 '+(-r)+' '+(-r)+' v '+(2*r-h)+' q 0 '+(-r)+' '+r+' '+(-r)+' Z'
}
function textColor(fill:string){
  const c=[1,3,5].map(i=>{const f=parseInt(fill.slice(i,i+2),16)/255;return f<=.04045?f/12.92:((f+.055)/1.055)**2.4})
  return .2126*c[0]+.7152*c[1]+.0722*c[2]>.179?'#182431':'#ffffff'
}
// Exact cubic extrema, unlike the viewport's conservative control-point box.
function pathBounds(d:string,fallback:WorldBounds){
  if(!d.includes(' C '))return fallback
  const n=d.match(/[-+]?(?:\d*\.)?\d+(?:e[-+]?\d+)?/gi)?.map(Number)
  if(n?.length!==8)return fallback
  const axis=(a:number,b:number,c:number,z:number)=>{
    const v=[a,z],p=-a+3*b-3*c+z,q=2*(a-2*b+c),r=b-a
    const root=(t:number)=>{if(t>0&&t<1){const u=1-t;v.push(u**3*a+3*u*u*t*b+3*u*t*t*c+t**3*z)}}
    if(Math.abs(p)<1e-12){if(q)root(-r/q)}else{const delta=q*q-4*p*r;if(delta>=0){root((-q+Math.sqrt(delta))/(2*p));root((-q-Math.sqrt(delta))/(2*p))}}
    return [Math.min(...v),Math.max(...v)]
  }
  const [left,right]=axis(n[0],n[2],n[4],n[6]),[top,bottom]=axis(n[1],n[3],n[5],n[7])
  return {left,right,top,bottom}
}
export function buildExportScene(snapshot:ExportSnapshot,scope:ExportScope):ExportScene{
  const {nodes,edges,groups}=snapshot
  if(nodes.length+edges.length+groups.length>50_000)throw problem()
  if(scope.kind==='region'&&!validExportBounds(scope.bounds))throw new Error('请框选宽高大于零的区域。')
  const ix=sceneVisibility(nodes,edges,groups),keys=scope.kind==='selection'?new Set<string>(scope.keys):null
  const selected=new Set<string>(),commands:DrawInstruction[]=[],labels:DrawInstruction[]=[]
  // Extended lines retain just their finite controls. Reserve each position in
  // paint order, then evaluate its true line against the eventual output box.
  const extended:{node:GeometryNode;at:number}[]=[]
  let currentTransform:Readonly<Matrix2D>|undefined
  let batchId:number|undefined,batchOpacity:number|undefined,nextBatch=0
  let chars=0,inkPoints=0,pathChars=0,union:WorldBounds|null=null
  const add=(op:DrawInstruction,list=commands)=>{
    if(currentTransform){
      const [a,b,c,d,e,f]=currentTransform,box=op.bounds
      const corners=[{x:box.left,y:box.top},{x:box.right,y:box.top},{x:box.right,y:box.bottom},{x:box.left,y:box.bottom}]
      op={...op,transform:currentTransform,bounds:pts(...corners.map(p=>({x:a*p.x+c*p.y+e,y:b*p.x+d*p.y+f})))}
    }
    if(scope.kind==='region'&&!boxesIntersect(op.bounds,scope.bounds))return
    if(batchId!==undefined)op={...op,batchId,batchOpacity}
    if(commands.length+labels.length>=60_000)throw problem()
    if(op.kind==='ink'||op.kind==='path'){
      pathChars+=op.d.length+(op.kind==='ink'?op.texture.length:0)
      if(pathChars>20*1024**2)throw problem()
    }
    Object.freeze(op.bounds);list.push(Object.freeze(op))
    union=union?unionBounds(union,op.bounds):{...op.bounds}
  }
  const path=(d:string,box:WorldBounds,fill:string,stroke?:string,lineWidth=0,dash=false,list=commands,style:{fillOpacity?:number;strokeOpacity?:number}={})=>{
    if(!d)return
    if(style.fillOpacity===0)fill=none
    if(style.strokeOpacity===0||stroke==='transparent'||stroke===none){stroke=undefined;lineWidth=0}
    if((fill===none||fill==='transparent')&&(!stroke||!lineWidth))return
    add({kind:'path',d,bounds:lineWidth?growBounds(box,lineWidth/2):box,fill,stroke,lineWidth,dash,...style},list)
  }
  const text=(value:string,x:number,baseline:number,size:number,weight:number,fill:string,list=commands,opacity=1,clip?:WorldBounds)=>{
    if(!value.trim()||!opacity)return
    const m=metrics(value,size,weight)
    const measured={left:x-m.actualBoundingBoxLeft,top:baseline-m.actualBoundingBoxAscent,right:x+m.actualBoundingBoxRight,bottom:baseline+m.actualBoundingBoxDescent}
    // Never serialize hidden overflow in a vector text element. Only a text
    // row intersecting the safe frame can be painted; a crossing row uses
    // pixels and its local clip in the sharing exporters.
    if(clip&&!boxesIntersect(measured,clip))return
    const clipped=clip&&!within(measured,clip)?clip:undefined
    const box=clipped?{left:Math.max(measured.left,clipped.left),top:Math.max(measured.top,clipped.top),right:Math.min(measured.right,clipped.right),bottom:Math.min(measured.bottom,clipped.bottom)}:measured
    if(clipped&&!validExportBounds(box))return
    add({kind:'text',value,x,y:baseline,size,weight,fill,bounds:box,...(opacity!==1?{opacity}:{}),...(clipped?{clip:Object.freeze({...clipped})}:{})},list)
  }
  for(const n of nodes)if(ix.visibleNodeIds.has(n.id)){
    const root=ix.roots.get(n.id)??n.id,g=ix.nodeMap.get(root)?.groupId
    if(!keys||keys.has('node:'+n.id)||keys.has('node:'+root)||g&&keys.has('group:'+g))selected.add(n.id)
  }
  for(const t of mindTreeLines(nodes)){
    const child=ix.nodeMap.get(t.id.slice(5))
    if(child?.kind==='mind'&&child.parentId&&selected.has(child.id)&&selected.has(child.parentId))
      path(treeCurve(t.from,t.to),pts(t.from,t.to),none,t.stroke,t.width)
  }
  for(const e of [...edges].sort(orderEdges)){
    if(!ix.visibleEdgeIds.has(e.id)||e.opacity===0)continue
    if(keys&&!keys.has('edge:'+e.id)&&!(e.groupId&&keys.has('group:'+e.groupId))&&
      !(e.from.kind==='node'&&e.to.kind==='node'&&selected.has(e.from.nodeId)&&selected.has(e.to.nodeId)))continue
    const g=edgeGeometry(e,ix.nodeMap)
    if(!g)continue
    const translucent=e.opacity!==undefined&&e.opacity<1
    batchId=translucent?++nextBatch:undefined;batchOpacity=translucent?e.opacity:undefined
    path(g.d,pathBounds(g.d,g.bounds),none,e.stroke,e.strokeWidth,e.dash)
    const arrow=(tip:Point,t:Point,sign:number)=>{
      const len=5*e.strokeWidth,dx=t.x*sign,dy=t.y*sign
      const back={x:tip.x-len*dx,y:tip.y-len*dy}
      const a={x:back.x-len/2*dy,y:back.y+len/2*dx},b={x:back.x+len/2*dy,y:back.y-len/2*dx}
      path('M '+xy(tip)+' L '+xy(a)+' L '+xy(b)+' Z',pts(tip,a,b),e.stroke)
    }
    if(e.arrow==='start'||e.arrow==='both')arrow(g.from,g.startTangent,-1)
    if(e.arrow==='end'||e.arrow==='both')arrow(g.to,g.endTangent,1)
    if(e.label){
      batchId=translucent?++nextBatch:undefined
      const val=truncateLabel(e.label,184),w=metrics(val,12,400).width+16,box=frame(g.label.x-w/2,g.label.y-12,w,24)
      path(rect(box.left,box.top,w,24,5),box,'#ffffff','#d7dde5',1,false,labels)
      text(val,box.left+8,g.label.y+4.4,12,400,'#202631',labels)
    }
    batchId=batchOpacity=undefined
  }
  for(const n of [...nodes].sort(orderNodes)){
    if(!selected.has(n.id))continue
    currentTransform=undefined
    if(n.kind==='geometry'){
      if(!n.opacity)continue
      if(n.geometryKind==='line'||n.geometryKind==='ray'){extended.push({node:n,at:commands.length});continue}
      const box=bounds(n),d=geometryPath(n,box)
      if(d)add({kind:'path',d,bounds:growBounds(box,n.strokeWidth/2),fill:none,stroke:n.stroke,lineWidth:n.strokeWidth,opacity:n.opacity})
      continue
    }
    // Keep old command coordinates for legacy nodes. For a transformed node,
    // build in local coordinates; refit every ink/text bound into world space.
    const customMind=n.kind==='mind'&&customMindAppearance(n)
    currentTransform=hasTransform(n)||customMind?Object.freeze(nodeMatrix(n)):undefined
    const x=currentTransform?0:n.x,y=currentTransform?0:n.y,{width:w,height:h}=n,box=frame(x,y,w,h)
    if(n.kind==='image'){add({kind:'image',assetId:n.assetId,bounds:box,...(currentTransform?{imageBounds:Object.freeze({...box})}:{})});continue}
    if(n.kind==='stroke'){
      if(n.brush.opacity===0)continue
      if(scope.kind==='region'&&!boxesIntersect(bounds(n),scope.bounds))continue
      for(const p of n.paths)inkPoints+=p.length
      if(inkPoints>180_000)throw problem()
      let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity
      for(const part of n.paths)for(const q of part){
        const r=inkRadius(n.brush,q.p),sx=x+q.x,sy=y+q.y
        left=Math.min(left,sx-r);right=Math.max(right,sx+r);top=Math.min(top,sy-r);bottom=Math.max(bottom,sy+r)
      }
      const d=inkPaths(n);add({kind:'ink',x,y,d:d.outline,texture:d.texture,fill:n.brush.color,opacity:n.brush.opacity,bounds:{left,right,top,bottom}});continue
    }
    if(n.kind==='shape'){
      const d=n.shape==='ellipse'?ellipse(x,y,w,h):n.shape==='rectangle'?rect(x,y,w,h):
        'M '+(x+w/2)+' '+y+' L '+(x+w)+' '+(y+h/2)+' L '+(x+w/2)+' '+(y+h)+' L '+x+' '+(y+h/2)+' Z'
      path(d,box,n.fill==='transparent'?none:n.fill,n.stroke,n.stroke==='transparent'?0:n.strokeWidth,false,commands,
        {...(n.fillOpacity!==undefined?{fillOpacity:n.fillOpacity}:{}),...(n.strokeOpacity!==undefined?{strokeOpacity:n.strokeOpacity}:{})})
    }else if(n.kind==='note')path(rect(x,y,w,h,6),box,n.fill,undefined,0,false,commands,n.fillOpacity!==undefined?{fillOpacity:n.fillOpacity}:{})
    else if(n.kind==='text'){
      if(n.showBackground)path(rect(x,y,w,h),box,n.backgroundColor??'#ffffff',undefined,0,false,commands,{fillOpacity:n.backgroundOpacity??1})
      if(n.showBorder){
        const lw=Math.min(n.borderWidth??1,w,h)
        if(lw>0){const r=lw/2;path(rect(x+r,y+r,w-lw,h-lw),frame(x+r,y+r,w-lw,h-lw),none,n.borderColor??'#536e83',lw,false,commands,{strokeOpacity:n.borderOpacity??1})}
      }
    }else if(customMind){
      const kind=n.mindShape??'rounded',d=outlinePath(kind,w,h),stroke=n.stroke??'#536e83',lw=n.strokeWidth??1
      const style={fillOpacity:n.fillOpacity??1,strokeOpacity:n.strokeOpacity??1}
      path(d,box,n.fillEnabled===false?none:n.fill,stroke,lw,false,commands,style)
      path(outlineDetails(kind,w,h),box,none,stroke,lw,false,commands,style)
    }else path(rect(x,y,w,h,n.parentId===null?15:12),box,n.fill)
    const opacity=n.kind==='text'||n.kind==='mind'?n.textOpacity??1:1
    if(!n.text.trim()||!opacity)continue
    chars+=n.text.length;if(chars>300_000)throw problem()
    const pad=n.kind==='note'?15:n.kind==='mind'?14:4,size=n.kind==='shape'?18:n.fontSize
    const weight=n.kind==='text'&&n.bold?700:n.kind==='mind'?(n.parentId===null?650:500):400
    const safe=customMind&&n.kind==='mind'?mindTextFrame(n):undefined
    const clip=safe?frame(x+safe.x,y+safe.y,safe.width,safe.height):undefined
    const tx=x+(safe?.x??pad),ty=y+(safe?.y??pad)
    const align=n.kind==='shape'?'center':n.align,inner=Math.max(1,safe?.width??w-2*pad),lines=wrapText(n.text,size,weight,inner),lineH=size*1.4
    const center=n.kind==='shape'||n.kind==='mind',start=safe?ty+(safe.height-lines.length*lineH)/2:center?y+(h-lines.length*lineH)/2:y+pad
    const color=n.kind==='note'?textColor(n.fill):n.kind==='shape'?(n.fill==='transparent'?'#202631':textColor(n.fill)):n.color
    for(let i=0;i<lines.length;i++){
      const value=lines[i];if(!value.trim())continue
      const m=metrics(value,size,weight),lx=tx+(align==='left'?0:align==='center'?(inner-m.width)/2:inner-m.width)
      const ascent=m.fontBoundingBoxAscent,descent=m.fontBoundingBoxDescent
      const baseline=start+i*lineH+(Number.isFinite(ascent+descent)?(lineH-ascent-descent)/2+ascent:size*1.03)
      text(value,lx,baseline,size,weight,color,commands,opacity,clip)
    }
  }
  currentTransform=undefined
  let extensionClip:WorldBounds|undefined,finalCommands=commands
  if(extended.length){
    let finite:WorldBounds|null=union
    for(const {node} of extended){const b=pts(...geometryControlPoints(node));finite=finite?unionBounds(finite,b):b}
    if(!finite)throw problem()
    const margin=scope.kind==='region'?0:scope.extensionMargin??0
    if(!Number.isFinite(margin)||margin<0||margin>1000)throw new Error('留白须在 0 至 1000 之间。')
    // When only extended primitives exist their two stored controls sometimes
    // have zero height/width. The intrinsic 24-unit breathing room is finite.
    extensionClip=scope.kind==='region'?{...scope.bounds}:growBounds(finite,margin+(union?0:24))
    const insert=new Map<number,DrawInstruction[]>()
    for(const {node,at} of extended){
      const [a,b]=geometryControlPoints(node)
      // Include the painted envelope: a wide line can graze a crop even
      // when its centreline lies outside. The compositor clips final pixels.
      const clipped=clipLinear(a,b,growBounds(extensionClip,node.strokeWidth/2),node.geometryKind==='ray'?'ray':'line')
      if(!clipped.length)continue
      const box=growBounds(pts(...clipped),node.strokeWidth/2)
      const op=Object.freeze({kind:'path' as const,d:'M '+xy(clipped[0])+' L '+xy(clipped[1]),fill:none,stroke:node.stroke,lineWidth:node.strokeWidth,
        opacity:node.opacity,bounds:Object.freeze(box)})
      const atIndex=insert.get(at);if(atIndex)atIndex.push(op);else insert.set(at,[op])
    }
    if(insert.size){finalCommands=[]
      for(let i=0;i<=commands.length;i++){for(const op of insert.get(i)??[])finalCommands.push(op);if(i<commands.length)finalCommands.push(commands[i])}
      union=extensionClip
    }
  }
  if(!union)throw new Error(scope.kind==='selection'?'当前没有选中的可见内容。':'这个范围没有可见内容，请调整范围。')
  // Commands keep only display values, no live scene objects, drafts, tags or IDs
  // (the image lookup token is used in memory, never serialized).
  return Object.freeze({bounds:Object.freeze(scope.kind==='region'?{...scope.bounds}:union),commands:Object.freeze(finalCommands.concat(labels)),region:scope.kind==='region',...(extensionClip?{extensionClip:Object.freeze(extensionClip)}:{})})
}
