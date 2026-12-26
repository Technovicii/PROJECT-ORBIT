import {useLayoutEffect,useRef,useState} from 'react'
import {captureObjectClipboard,pasteObjectClipboard,planObjectClipboard} from './objectClipboard'
import type {SelectionIndex,SelectionKey} from './selectionGeometry'
import type {CanvasNode} from './nodes'
import type {CanvasEdge} from './edges'
import type {CanvasSceneController} from './useCanvasScene'
import {hitNode} from './nodeGeometry'
import {hitEdge} from './edgeGeometry'
import {menuLayers} from './menuLayers'
import type {MenuAction,MenuEntry} from './CanvasContextMenu'
import type {Point,Size,CanvasView} from './viewport'
import {worldToScreen} from './viewport'
import type {WorldBounds} from './nodeGeometry'

type Ctx={local:Point;world:Point;keys:SelectionKey[];raw?:string;edge?:string;readOnly:boolean;clipReason?:string;rev:string;focus:HTMLElement|null}
type Plan=ReturnType<typeof planObjectClipboard>
type Clip=Awaited<ReturnType<typeof captureObjectClipboard>>
type Options={scene:CanvasSceneController;index:SelectionIndex;keys:SelectionKey[];area:WorldBounds|null;nodes:CanvasNode[];edges:CanvasEdge[];blocked:()=>boolean;
 view:()=>CanvasView;size:()=>Size;surface:()=>HTMLElement|null;notice:(s:string)=>void;prepare:()=>void;choose:(keys:SelectionKey[],raw?:string)=>void;
 selectionCommand:(action:string,keys:SelectionKey[])=>void;groupReason?:string;ungroupReason?:string;deleteMind:()=>void;draw:(kind:'text'|'note'|'image',point:Point)=>void;
 fit:()=>void;sample:(item:CanvasNode|CanvasEdge)=>void;applyFormat:()=>void;hasFormat:boolean}
export function useCanvasContextMenu(o:Options){
 const [menu,setMenu]=useState<Ctx|null>(null),[confirm,setConfirm]=useState<{ctx:Ctx;plan:Plan}|null>(null),[hasClip,setHasClip]=useState(false)
 const clip=useRef<Clip|null>(null),capture=useRef<AbortController|null>(null)
 useLayoutEffect(()=>()=>{capture.current?.abort();clip.current=null},[])
 function focus(el?:HTMLElement|null){if(el?.isConnected)el.focus({preventScroll:true});else o.surface()?.focus({preventScroll:true})}
 function close(restore=true){setMenu(null);if(restore)focus(menu?.focus)}
 function open(local:Point,world:Point,via:'pointer'|'keyboard'|'more',event?:Event){
   if(o.blocked()||capture.current||!o.scene.snapshot())return false
   const b=o.scene.snapshot()!.board,selected=o.keys
   let raw:string|undefined,edge:string|undefined,key:SelectionKey|undefined,keys:SelectionKey[]=[],readOnly=false
   if(via==='pointer'){
     const el=event?.target instanceof Element?event.target:null
     const edgeEl=el?.closest<HTMLElement>('[data-canvas-edge-id],[data-canvas-edge-hit-id]'),edgeId=edgeEl?.dataset.canvasEdgeId??edgeEl?.dataset.canvasEdgeHitId
     const tagged=edgeId&&o.index.visibleEdgeIds.has(edgeId)?o.index.edgeMap.get(edgeId):undefined
     const n=tagged?null:hitNode(o.nodes,world,o.view().scale),e=n?null:tagged??hitEdge(o.edges,o.nodes,world,o.view().scale)
     raw=n?.id;edge=e?.id
     key=raw?o.index.nodeKeys.get(raw):edge?o.index.edgeKeys.get(edge):undefined
     readOnly=!!(n&&!o.index.editableNodeIds.has(n.id)||e&&!o.index.editableEdgeIds.has(e.id)||key&&o.index.units.get(key)?.locked)
     const inside=!n&&!e&&o.area&&(selected.length>1||selected[0]?.startsWith('group:'))&&world.x>=o.area.left&&world.x<=o.area.right&&world.y>=o.area.top&&world.y<=o.area.bottom
     if(inside)keys=[...selected]
     else if(!readOnly&&key){
       keys=selected.includes(key)?[...selected]:[key]
       if(keys.length===1&&!key.startsWith('group:'))o.choose(keys,raw)
       else if(!selected.includes(key))o.choose(keys)
     }else o.choose([])
     if(keys.length>1||key?.startsWith('group:')){raw=undefined;edge=undefined}
   }else{
     keys=[...selected];raw=keys.length===1?o.scene.selected??undefined:undefined;edge=keys.length===1?o.scene.selectedEdge??undefined:undefined
   }
   o.prepare()
   const previous=via!=='pointer'&&document.activeElement instanceof HTMLElement?document.activeElement:o.surface()
   // Check lightweight layer flags once on opening. Folded descendants are
   // intentionally included; a truly hidden or locked member is never copied.
   const direct=raw?o.index.nodeMap.get(raw):undefined
   let clipReason=direct?.kind==='mind'&&direct.parentId!==null?'请选根节点复制或剪切整棵导图；单个分支可用导图的移动或删除操作。':undefined
   if(!clipReason&&keys.some(k=>{const u=o.index.units.get(k);return !u||u.locked||u.nodeIds.some(id=>o.index.nodeMap.get(id)?.hidden||o.index.lockedNodeIds.has(id))||u.edgeIds.some(id=>o.index.edgeMap.get(id)?.hidden||o.index.lockedEdgeIds.has(id))}))
     clipReason='选区内含隐藏或锁定成员，不能复制或剪切。'
   setMenu({local,world,keys,raw,edge,readOnly,clipReason,rev:b.revision,focus:previous});return true
 }
 function openFrom(via:'keyboard'|'more'){
   const v=o.view(),size=o.size(),a=o.area,n=o.scene.selected&&o.index.nodeMap.get(o.scene.selected)
   const world=n?{x:n.x+n.width/2,y:n.y+n.height/2}:a?{x:(a.left+a.right)/2,y:(a.top+a.bottom)/2}:{x:v.cx,y:v.cy}
   return open(worldToScreen(world,v,size)??{x:size.width/2,y:size.height/2},world,via)
 }
 function checked(ctx:Ctx){const board=o.scene.snapshot()?.board
   if(o.blocked()||!board||board.revision!==ctx.rev){o.notice('画布已改变或仍在编辑，请重新打开快捷菜单。');return null}
   return board
 }
 function target(ctx:Ctx){return ctx.raw?o.index.nodeMap.get(ctx.raw):ctx.edge?o.index.edgeMap.get(ctx.edge):undefined}
 function entries(ctx:Ctx):MenuEntry[]{
   const pasteDisabled=!hasClip,ph=pasteDisabled?'对象剪贴板仅限当前画布，请先复制对象。系统图片可用 Ctrl/⌘+V 或「插入图片」。':undefined
   if(ctx.readOnly)return [{label:'粘贴到此处',disabled:pasteDisabled,hint:ph},{label:'适应全部'}]
   if(!ctx.keys.length)return [{label:'粘贴到此处',disabled:pasteDisabled,hint:ph},{label:'新建文本'},{label:'新建便签'},{label:'插入图片'},{label:'全选',disabled:!o.index.selectable.length},{label:'适应全部'}]
   const obj=target(ctx),reason=ctx.clipReason
   const a:MenuEntry[]=[{label:'剪切',disabled:!!reason,hint:reason},{label:'复制',disabled:!!reason,hint:reason},{label:'粘贴',disabled:pasteDisabled,hint:ph}]
   if(obj&&(!('kind' in obj)||obj.kind!=='image'))a.push({label:'格式刷'})
   if(o.hasFormat)a.push({label:'应用已取样格式'})
   if(ctx.keys.length>1)a.push({label:'组合',disabled:!!o.groupReason,hint:o.groupReason})
   if(ctx.keys.some(k=>k.startsWith('group:')))a.push({label:'解组',disabled:!!o.ungroupReason,hint:o.ungroupReason})
   return [...a,{label:'锁定'},{label:'置顶'},{label:'置底'},{label:'删除'}]
 }
 async function finishCapture(ctx:Ctx,plan:Plan,cut:boolean){
   if(capture.current||!checked(ctx))return
   const token=new AbortController();capture.current=token
   try{
     const value=await captureObjectClipboard(plan,token.signal)
     if(token.signal.aborted||!checked(ctx))return
     clip.current=value;setHasClip(true)
     if(cut&&plan.deletion){const ok=await o.scene.execute(plan.deletion);if(token.signal.aborted)return;if(ok){o.choose([]);o.notice('已剪切到当前画布剪贴板，可撤销。')}
       else o.notice('本次未移除原件，副本仍在当前画布剪贴板。可重试保存以完成剪切，或先放弃失败操作再粘贴。')}
     else o.notice('已复制到当前画布剪贴板。打开目标处的快捷菜单即可粘贴。')
   }catch(e){if(!token.signal.aborted)o.notice(e instanceof Error?e.message:'未能复制，原件未改变。')}
   finally{if(capture.current===token)capture.current=null}
 }
 function run(ctx:Ctx,action:MenuAction){
   const b=checked(ctx);close(false);if(!b)return
   focus(ctx.focus)
   try{
     if(action==='全选'){o.choose(o.index.selectable);return}
     if(action==='适应全部'){o.fit();return}
     if(action==='新建文本'||action==='新建便签'||action==='插入图片'){o.draw(action==='新建文本'?'text':action==='新建便签'?'note':'image',ctx.world);return}
     if(action==='粘贴'||action==='粘贴到此处'){
       if(!clip.current){o.notice('当前画布剪贴板为空，请先复制对象。');return}
       const p=pasteObjectClipboard(clip.current,o.index,b,ctx.world)
       void o.scene.execute(p.mutation).then(ok=>{if(ok){o.choose(p.selection);o.notice('已粘贴到指定位置。')}});return
     }
     if(ctx.readOnly||!ctx.keys.length)return
     const obj=target(ctx)
     if(action==='复制'||action==='剪切'){
       if(ctx.clipReason){o.notice(ctx.clipReason);return}
       const cut=action==='剪切',plan=planObjectClipboard(o.index,ctx.keys,b,cut?'cut':'copy')
       if(cut&&(plan.treeCount||plan.crossingCount)){setConfirm({ctx,plan});return}
       void finishCapture(ctx,plan,cut);return
     }
     if(action==='格式刷'&&obj){o.sample(obj);return}
     if(action==='应用已取样格式'){o.applyFormat();return}
     if(action==='删除'&&obj&&'kind' in obj&&obj.kind==='mind'){o.deleteMind();return}
     if(action==='删除'||action==='组合'||action==='解组'){o.selectionCommand(action==='删除'?'delete':action==='组合'?'group':'ungroup',ctx.keys);return}
     if(action==='锁定'||action==='置顶'||action==='置底'){
       const m=menuLayers(o.index,ctx.keys,action==='锁定'?'lock':action==='置顶'?'front':'back',ctx.raw)
       if(m.changes.length||m.edgeChanges?.length||m.groupChanges?.length)void o.scene.execute(m).then(ok=>{if(ok&&action==='锁定')o.choose([])})
     }
   }catch(e){o.notice(e instanceof Error?e.message:'操作未完成，原件未改变。')}
 }
 return {menu,confirm,hasClip,open,openFrom,close,entries,run,cancelCut:()=>{setConfirm(null);focus(confirm?.ctx.focus)},
   confirmCut:()=>{const d=confirm;setConfirm(null);if(d)void finishCapture(d.ctx,d.plan,true)}}
}
