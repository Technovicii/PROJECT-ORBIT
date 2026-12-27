import { CanvasMinimap, CanvasSearchPanel, NavigationButtons, SearchHighlight } from './CanvasNavigationControls'
import { useCanvasNavigation } from './useCanvasNavigation'
import { useCanvasFocus } from './useCanvasFocus'
import { Grip, Maximize2, Minimize2 } from 'lucide-react'
import './canvasFocus.css'
import { sampleArtwork } from './sampleArtwork'
import { CanvasPaletteProvider } from './CanvasPalette'
import { applyMindAppearance, type MindAppearancePatch } from './formatBrush'
import { useCanvasContextMenu } from './useCanvasContextMenu'
import { CanvasContextMenu, CutConfirm } from './CanvasContextMenu'
import { MoreHorizontal } from 'lucide-react'
import { useStrokeEditor } from './useStrokeEditor'
import { useFormatBrush } from './useFormatBrush'
import { MindAppearance, BrushSwitch, BrushInfo } from './CanvasAppearance'
import { usePrecisionEditor } from './usePrecisionEditor'
import { GeometryShelf, PrecisionHelp, PrecisionHandles, GeometryDraft, BatchTransform } from './CanvasPrecisionTools'
import { transformSelection } from './selectionTransform'
import { nodeCssTransform, worldBox } from './nodeTransform'
import './canvasPrecision.css'
import { DraftingCompass,Pencil,Eraser,Download,FileImage,FileArchive } from 'lucide-react'
import { createContext, lazy, Suspense, useContext } from 'react'
import type { SelectionKey } from './selectionGeometry'
import { BoardMenu } from './CanvasCatalogActions'
import { CanvasFileDialog } from './CanvasFileDialog'
import './canvasExport.css'
const loadExportDialog=canvasModule(()=>import('./CanvasExportDialog').then(m=>({default:m.CanvasExportDialog})))
const loadTransferDialog=canvasModule(()=>import('./CanvasTransferDialog').then(m=>({default:m.CanvasTransferDialog})))
import { CanvasInkTools } from './CanvasInkTools'
import { useCanvasInk } from './useCanvasInk'
import { Layers, Magnet, Grid2X2, Scan } from 'lucide-react'
import { CanvasLayerPanel, CanvasBatchBar } from './CanvasLayerPanel'
import { CanvasSelectionOverlay, BatchDeleteDialog } from './CanvasSelectionOverlay'
import { useCanvasSelection } from './useCanvasSelection'
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, Check, CircleHelp, Crosshair, Hand, Minus, Plus, RotateCw, X, MousePointer2, Type, StickyNote, Shapes, Image as ImageIcon, Undo2, Redo2, Link2, Network, Maximize } from 'lucide-react'
import { lastBoard, rememberBoard } from './canvasSession'
import { useCanvasGuard } from './useCanvasGuard'
import { canvasModule } from './canvasModule'
import type { RegisterLeaveGuard } from '../navigation'
import { uniqueKey, type Board, type CanvasView } from './model'
import { canvasErrorMessage, loadAsset, subscribeBoard } from './storage'
import { createViewSaver } from './viewSaver'
import { useCanvasViewport } from './useCanvasViewport'
import { worldTransform, worldToScreen, visibleBounds, type Point } from './viewport'
import { CanvasNameInput, CanvasTitleButton } from './CanvasName'
import { useCanvasName } from './useCanvasName'
import { useCanvasScene } from './useCanvasScene'
import { CanvasElement, CanvasEditActions } from './CanvasElements'
import { CanvasProperties, CanvasSelectionBar, type NodeAction } from './CanvasProperties'
import { createNode, type CanvasNode, type CanvasAsset, type MindNode } from './nodes'
import { CanvasEdges, CanvasEdgeControls } from './CanvasEdges'
import { edgeGeometry, validEdgePlacement, sameEndpoint } from './edgeGeometry'
import { createEdge, checkedEdge, edgeKey, edgeNodeIds, type CanvasEdge } from './edges'
import type { EdgeGesture } from './edgeInteraction'
import { mindRoot, mindChildren, mindDescendants, hiddenMindIds, mindDraft, mindEdit, mindReparent, mindMoveRoot, mindDelete, mindOrganize, mindReorder, mindTreeLines } from './mindmap'
import { MindControls, EdgeControls, CanvasTargetPanel, MindDeleteDialog, type MindAction, type DeletePrompt } from './CanvasRelationUI'
import type { NodeGesture } from './elementInteraction'
import { createBox, hitNode, moveBox, visibleNodes, type CanvasTool } from './nodeGeometry'
import { useCanvasImports } from './useCanvasImports'
import { CanvasSessionRecovery, type Recovery } from './CanvasSessionRecovery'
import { loadTextDraft, type TextDraft } from './textDraft'
import { imageSizeForView, localImageFiles } from './imageAssets'

export interface CanvasSession { board: Board; view: CanvasView; viewReset: boolean }
const hintKey = 'orbit.canvas.gestureHelpSeen'
function firstHint() { try { return localStorage.getItem(hintKey) !== 'yes' } catch { return true } }
function markHintSeen() { try { localStorage.setItem(hintKey, 'yes') } catch { /* Optional preference. */ } }

const ActionFailure = createContext<(error: unknown) => void>(error => { throw error })
function Tool({ label, action, children, disabled, pressed }: { label: string; action: () => unknown; children: ReactNode; disabled?: boolean; pressed?:boolean }) {
  const report = useContext(ActionFailure)
  async function run() {
    try { await action() }
    catch (error) { report(error) }
  }
  return <button type="button" aria-label={label} title={label} onClick={run} disabled={disabled} aria-pressed={pressed}>{children}</button>
}
function useLive<A extends unknown[],R>(callback:(...args:A)=>R) {
  const ref=useRef(callback); useLayoutEffect(()=>{ref.current=callback},[callback])
  return useCallback((...args:A)=>ref.current(...args),[])
}
const editable=(target:EventTarget|null)=>target instanceof Element&&!!target.closest('input,textarea,select,[contenteditable=true]')
const toolItems: {tool:CanvasTool;label:string;icon:ReactNode}[]=[
  {tool:'select',label:'选择工具',icon:<MousePointer2/>},{tool:'hand',label:'平移工具',icon:<Hand/>},
  {tool:'text',label:'文字工具',icon:<Type/>},{tool:'note',label:'便签工具',icon:<StickyNote/>},
  {tool:'rectangle',label:'形状工具',icon:<Shapes/>},{tool:'image',label:'图片工具',icon:<ImageIcon/>},
  {tool:'pen',label:'画笔工具',icon:<Pencil/>},{tool:'geometry',label:'几何绘制',icon:<DraftingCompass/>},{tool:'eraser',label:'橡皮擦工具',icon:<Eraser/>},
  {tool:'line',label:'连线工具',icon:<Link2/>},{tool:'mind',label:'思维导图工具',icon:<Network/>},
]
interface WorkspaceProps {
  onRestore?: (failure?: string) => void
  session: CanvasSession; editOnOpen: boolean; onExit: () => void; registerLeaveGuard: RegisterLeaveGuard
}
export function CanvasWorkspace(props: WorkspaceProps) {
  const [recovery, setRecovery] = useState<Recovery | null>(null)
  // Unmount the original editing surface on invalidation. This detaches input
  // handlers, releases all image URLs and drops undo/redo without losing a draft.
  return recovery ? <CanvasSessionRecovery recovery={recovery} boardId={props.session.board.id}
    title={props.session.board.title} onExit={props.onExit} registerLeaveGuard={props.registerLeaveGuard}/> :
    <CanvasOpenEditor {...props} onInvalid={setRecovery}/>
}
function CanvasOpenEditor({ session, editOnOpen, onExit, registerLeaveGuard, onRestore, onInvalid }: WorkspaceProps & {
  onInvalid: (recovery: Recovery) => void
}) {
  const [CanvasTransferDialog] = useState(() => lazy(loadTransferDialog))
  const [CanvasExportDialog] = useState(() => lazy(loadExportDialog))
  const [board, setBoard] = useState(session.board)
  const retired=useRef(false)
  const editorRoot=useRef<HTMLElement>(null),focusToolbar=useRef<HTMLDivElement>(null),focusExportTrigger=useRef<HTMLButtonElement>(null)
  const focusReturn=useRef<{panel:boolean;properties:boolean;menu:boolean;help:boolean;shape:boolean;precision:boolean;inkCollapsed:boolean;navSearch:boolean;navMini:boolean;tool:CanvasTool;node:string|null;edge:string|null}|null>(null)
  const exportTrigger=useRef<HTMLButtonElement>(null),preparing=useRef<AbortController|null>(null)
  const [exportMenu,setExportMenu]=useState<HTMLButtonElement|null>(null),[exportBusy,setExportBusy]=useState(false)
  const [fileDialog,setFileDialog]=useState<{kind:'work'|'archive';board:Board;keys:SelectionKey[];view:CanvasView;surface:HTMLElement}|null>(null)
  const onExpired=useLive((reason:string, draft?:TextDraft)=>freeze(reason,draft))
  const scene=useCanvasScene(session.board,onExpired)
  const restoring = useRef(!!onRestore)
  useLayoutEffect(() => {
    if (!restoring.current || (!scene.state && !scene.readError)) return
    restoring.current = false
    onRestore?.(scene.readError)
  }, [scene.state, scene.readError, onRestore])
  const currentBoard=scene.state?.board??board
  const [notice, setNotice] = useState(session.viewReset ? '此画布的视角记录异常，已临时显示原点。移动视角可重新保存，画布本身未被删除。' : '')
  const name = useCanvasName(b=>{setBoard(b);scene.adoptBoard(b)}, copy => {setNotice('已另存为新画布「' + copy.title + '」。原画布未被覆盖，可返回列表打开。');scene.reload()}, editOnOpen ? session.board : null, b=>{
    if(b.lifecycle!==session.board.lifecycle){onExpired('已经恢复，旧编辑会话已失效');return}
    setBoard(b);scene.reload()
  })
  const [helpOpen, setHelpOpen] = useState(firstHint)
  const hintVisible = useRef(helpOpen)
  const showHelp = (value: boolean) => {
    hintVisible.current = value; setHelpOpen(value); if (!value) markHintSeen()
  }
  const [tool,setTool]=useState<CanvasTool>('select')
  const [shapeMenu,setShapeMenu]=useState(false)
  const [properties,setProperties]=useState(false)
  const [batchTransform,setBatchTransform]=useState(false)
  const [menu,setMenu]=useState(false)
  const [targetMode,setTargetMode]=useState<'move'|'connect'|null>(null)
  const [deletePrompt,setDeletePrompt]=useState<DeletePrompt|null>(null)
  const [edgeEdit,setEdgeEdit]=useState<{edge:CanvasEdge;text:string}|null>(null)
  const edgeWrite=useRef(false)
  const graphNodes=useMemo(()=>{
    if(scene.edit?.node.kind!=='mind')return scene.nodes
    const id=scene.edit.node.id,existing=scene.state?.nodes.find(n=>n.id===id)
    const draft=scene.nodes.find(n=>n.id===id)
    const rest=scene.nodes.filter(n=>n.id!==id)
    return existing?[...rest,{...existing,width:draft?.width??existing.width,height:draft?.height??existing.height}]:rest
  },[scene.nodes,scene.edit,scene.state])
  const hidden=useMemo(()=>hiddenMindIds(graphNodes),[graphNodes])
  const [selectionScale,setSelectionScale]=useState(session.view.scale)
  const v4=useCanvasSelection({scene,sourceNodes:graphNodes,scale:selectionScale,notice:setNotice,busy:()=>locked(),focus:()=>viewport.surfaceRef.current?.focus({preventScroll:true}),getView:()=>viewport.getView(),locate:b=>viewport.centerOn({x:(b.left+b.right)/2,y:(b.top+b.bottom)/2})})
  const inputNodes=v4.visibleNodes, inputEdges=v4.visibleEdges
  const focusAfterEdit=useRef<string|null>(null)
  const fileInput=useRef<HTMLInputElement>(null),imageAt=useRef<Point|null>(null)
  useLayoutEffect(()=>{const el=fileInput.current,clear=()=>{imageAt.current=null};el?.addEventListener('cancel',clear);return()=>el?.removeEventListener('cancel',clear)},[])
  const actionLock=useRef(false)
  const [ratioBusy,setRatioBusy]=useState(false)
  const importViewport=useRef({size:{width:0,height:0},view:session.view})
  const saver = useRef<ReturnType<typeof createViewSaver> | null>(null)
  const [save, setSave] = useState<'saved' | 'saving' | 'failed'>('saved')
  const [saveError, setSaveError] = useState('')
  useLayoutEffect(() => {
    let mounted = true
    const current = createViewSaver(session.board.id, (status, e) => {
      if (!mounted) return
      setSave(status); setSaveError(status === 'failed' ? canvasErrorMessage(e) : '')
      if (status === 'saved' && typeof e === 'string') setNotice(e)
    }, session.board.lifecycle)
    saver.current = current
    function background() { if (current.dirty()) void current.flush() }
    function hidden() { if (document.visibilityState === 'hidden') background() }
    window.addEventListener('pagehide', background); document.addEventListener('visibilitychange', hidden)
    return () => {
      mounted = false; current.dispose(); saver.current = null
      window.removeEventListener('pagehide', background); document.removeEventListener('visibilitychange', hidden)
    }
  }, [session.board.id, session.board.lifecycle])
  const changed = useCallback((view: CanvasView) => {
    setSelectionScale(view.scale);saver.current?.update(view)
    if (hintVisible.current) { hintVisible.current = false; setHelpOpen(false); markHintSeen() }
  }, [])
  const commit = useCallback(() => { if (saver.current?.dirty()) void saver.current.flush() }, [])
  const imports=useCanvasImports(async(image,anchor,file)=>{
    if(retired.current)return false
    const size=imageSizeForView(image.width,image.height,importViewport.current.size,importViewport.current.view.scale)
    const asset:CanvasAsset={id:uniqueKey(),boardId:board.id,...image}
    const node={...createNode('image',board.id,{x:anchor.x-size.width/2,y:anchor.y-size.height/2,...size},topZ()),assetId:asset.id,alt:file.name.slice(0,200)} as CanvasNode
    v4.choose([`node:${node.id}`])
    return scene.execute({changes:[{before:null,after:node}],assets:[asset],sourceFile:file})
  })
  const nextLayer=useMemo(()=>scene.nodes.reduce((z,n)=>Math.max(z,n.z),0)+1,[scene.nodes])
  function topZ(){return nextLayer}
  const ink=useCanvasInk({scene,tool,notice:setNotice,canStart:()=>!!scene.snapshot()&&!nav.temporary&&!retired.current&&(!scene.locked()||ink.ownedWrite()&&!scene.snapshot()?.error)&&!v4.confirmation&&!scene.edit&&!edgeEdit&&!deletePrompt&&!name.blocked()&&!name.editing&&!imports.locked()&&!actionLock.current,
    onStart:()=>{if(hintVisible.current)showHelp(false)}})
  const precise=usePrecisionEditor({boardId:board.id,nextZ:topZ,allowed:()=>!locked(),notice:setNotice,
    state:()=>({nodes:inputNodes,index:v4.index,keys:v4.keys,area:v4.area,smart:v4.smart,geometry:tool==='geometry'}),
    apply:m=>{void scene.execute(m)},add:n=>{setNotice('');setTool('select');showHelp(false);void scene.execute({changes:[{before:null,after:n}]}).then(ok=>{if(ok){v4.choose([`node:${n.id}`]);setProperties(false)}})}})
  const strokeEditor=useStrokeEditor(scene,setNotice)
  const brush=useFormatBrush({index:v4.index,nodes:inputNodes,edges:inputEdges,keys:v4.keys,scene,locked,notice:setNotice,focus:()=>viewport.surfaceRef.current?.focus({preventScroll:true})})
  function sampleBrush(item:CanvasNode|CanvasEdge,continuous:boolean){
    if(locked())return
    precise.cancel();precise.setOpen(false);setTool('select');setProperties(false);setMenu(false);showHelp(false);brush.sample(item,continuous)
  }
  function brushButton(item:CanvasNode|CanvasEdge){return <BrushSwitch active={brush.active} continuous={brush.mode==='continuous'} onClick={v=>sampleBrush(item,v)}/>}
  const quick=useCanvasContextMenu({scene,index:v4.index,keys:v4.keys,area:v4.area,nodes:inputNodes,edges:inputEdges,blocked:()=>locked()||precise.dirty()||strokeEditor.dirty()||!!fileDialog||exportBusy,
    view:()=>viewport.getView(),size:()=>viewport.size,surface:()=>viewport.surfaceRef.current,notice:setNotice,
    prepare:()=>{setMenu(false);setProperties(false);setTargetMode(null);setShapeMenu(false);precise.setOpen(false);setTool('select');showHelp(false)},
    choose:v4.choose,selectionCommand:v4.runAction,groupReason:v4.reasons.group,ungroupReason:v4.reasons.ungroup,deleteMind:()=>mindAction('delete'),
    draw:(kind,p)=>{if(kind==='image'){imageAt.current=p;fileInput.current?.click()}else create({type:'create',kind,box:createBox(kind,p,p,false)})},
    fit:()=>fitNodes(inputNodes,true),sample:item=>sampleBrush(item,false),applyFormat:brush.selection,hasFormat:!!brush.source})
  function mindAppearance(ids:string[],patch:MindAppearancePatch,restore=false){
    if(locked())return
    try{const plan=applyMindAppearance(v4.index,ids,patch,restore)
      if(plan.reason)setNotice(plan.reason);else if(plan.mutation){setNotice('');void scene.execute(plan.mutation)}
    }catch(e){setNotice(canvasErrorMessage(e))}
  }
  function transform(op:{rotate?:number;flip?:'x'|'y';reset?:boolean}){
    if(locked())return
    const result=transformSelection(v4.index,v4.keys,op)
    if(result.reason)setNotice(result.reason);else if(result.mutation)void scene.execute(result.mutation)
  }
  function contentBusy(){return ink.dirty()|| !!v4.confirmation||retired.current||scene.locked()||!!scene.edit||!!edgeEdit||!!deletePrompt||name.blocked()||!!name.editing||imports.locked()||actionLock.current}
  function locked(){return contentBusy()||nav.temporary}
  function select(id:string|null){if(nav.temporary||scene.edit||edgeEdit||deletePrompt)return;v4.pickNode(id);if(id!==scene.selected){setProperties(false);setMenu(false);setTargetMode(null)}}
  function selectEdge(id:string|null){if(nav.temporary||scene.edit||edgeEdit||deletePrompt)return;v4.pickEdge(id);setProperties(false);setMenu(false);setTargetMode(null)}
  function selectedEdge(){return inputEdges.find(e=>e.id===scene.selectedEdge)}
  function focusNode(id:string){
    focusAfterEdit.current=id
    requestAnimationFrame(()=>{
      if(focusAfterEdit.current!==id)return
      const el=viewport.surfaceRef.current?.querySelector<HTMLElement>('.canvas-node[data-canvas-node-id="'+CSS.escape(id)+'"]')
      if(el&&!el.querySelector('textarea')){focusAfterEdit.current=null;el.focus({preventScroll:true})}
    })
  }
  async function commitEditor(){
    const d=scene.edit
    if(await scene.commitEdit()&&d?.node.kind==='mind')focusNode(d.node.id)
  }
  function mindCommand(changes:ReturnType<typeof mindEdit>) {if(changes.length)void scene.execute({changes})}
  function safeMind(action:()=>void){try{action()}catch(e){setNotice(canvasErrorMessage(e))}}
  function startMind(mode:'root'|'child'|'sibling',point:Point,nodeId:string|null=null){
    if(locked())return
    safeMind(()=>{let n=mindDraft(scene.nodes,board.id,nodeId,mode,point,topZ());if(mode==='root'){const accent=getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();if(/^#[\da-f]{6}$/i.test(accent))n={...n,fill:accent,color:'#07181d'}};setTool('select');setMenu(false);setTargetMode(null);select(n.id);scene.begin(n,true)})
  }
  function patchEdge(next:CanvasEdge,fromLabel=false){
    if(scene.locked()||(!fromLabel&&locked()))return Promise.resolve(false)
    const before=scene.edges.find(e=>e.id===next.id)??null
    try{
      checkedEdge(next,board.id)
      if(scene.edges.some(e=>e.id!==next.id&&edgeKey(e)===edgeKey(next)))throw new Error('相同端点与样式的连线已存在。')
      if((!before||!sameEndpoint(before.from,next.from)||!sameEndpoint(before.to,next.to))&&!validEdgePlacement(next.from,next.to,inputNodes,viewport.getView().scale))throw new Error('不允许自连或零长度连线。')
    }catch(e){setNotice(e instanceof Error?e.message:canvasErrorMessage(e));return Promise.resolve(false)}
    return scene.execute({changes:[],edgeChanges:[{before,after:next}]})
  }
  function commitEdge(action:EdgeGesture) {
    if(locked())return
    showHelp(false)
    if(action.type==='create'){
      const edge=createEdge(board.id,action.from,action.to)
      void patchEdge(edge).then(ok=>{if(ok){setTool('select');selectEdge(edge.id)}})
    }else{
      const edge=scene.edges.find(e=>e.id===action.edge.id)
      if(edge&&edge.revision===action.edge.revision)void patchEdge({...edge,[action.side]:action.endpoint})
    }
  }
  function editEdge(id:string){
    const edge=inputEdges.find(e=>e.id===id);if(!edge||locked()||!v4.index.editableEdgeIds.has(id))return
    const key=v4.index.edgeKeys.get(id);if(key&&v4.enterGroup(key))return
    selectEdge(id);setEdgeEdit({edge,text:edge.label})
  }
  async function submitEdge(){
    if(!edgeEdit||scene.locked())return
    const actual=scene.edges.find(e=>e.id===edgeEdit.edge.id)
    if(!actual||actual.revision!==edgeEdit.edge.revision){setNotice('连线已变化，草稿未覆盖新记录。请复制标签后取消。');return}
    if(actual.label===edgeEdit.text){setEdgeEdit(null);return}
    edgeWrite.current=true
    if(await patchEdge({...actual,label:edgeEdit.text},true)){setEdgeEdit(null);edgeWrite.current=false}
  }
  function cancelEdge(){if(scene.state?.busy)return;if(edgeWrite.current&&scene.state?.error)scene.discard();edgeWrite.current=false;setEdgeEdit(null);viewport.surfaceRef.current?.focus()}
  async function retryScene(){if(await ink.retry())return;if(await scene.retry()){if(edgeWrite.current){edgeWrite.current=false;setEdgeEdit(null)}else if(scene.edit?.node.kind==='mind')focusNode(scene.edit.node.id)}}
  async function deleteEdge(){const edge=selectedEdge();if(!edge||locked())return;if(await scene.execute({changes:[],edgeChanges:[{before:edge,after:null}]}))selectEdge(null)}
  function fitNodes(nodes:CanvasNode[],allEdges=false){
    const b={left:Infinity,top:Infinity,right:-Infinity,bottom:-Infinity}
    const include=(box:ReturnType<typeof worldBox>)=>{b.left=Math.min(b.left,box.left);b.top=Math.min(b.top,box.top);b.right=Math.max(b.right,box.right);b.bottom=Math.max(b.bottom,box.bottom)}
    for(const n of nodes)if(nav.temporary||!hidden.has(n.id))include(worldBox(n))
    if(allEdges)for(const e of inputEdges)for(const ep of [e.from,e.to])if(ep.kind==='point')include({left:ep.x,top:ep.y,right:ep.x,bottom:ep.y})
    if(!Number.isFinite(b.left)){viewport.resetOrigin();return}
    viewport.fitWorldRect(b)
    if((b.right-b.left)*.1>viewport.size.width||(b.bottom-b.top)*.1>viewport.size.height)setNotice('画布已缩至 10% 的最小倍率，范围仍超出屏幕，可平移查看。')
  }
  function foldMind(id:string){
    if(locked())return
    const node=scene.nodes.find(n=>n.id===id)
    if(node?.kind!=='mind'||!v4.index.editableNodeIds.has(id))return
    safeMind(()=>{if(!node.collapsed&&scene.selected&&mindDescendants(scene.nodes,id).some(n=>n.id===scene.selected))select(id)
      mindCommand(mindEdit(scene.nodes,{...node,collapsed:!node.collapsed}));focusNode(id)})
  }
  function mindAction(action:MindAction){
    const node=selectedNode();if(node?.kind!=='mind'||locked())return
    safeMind(()=>{
      if(action==='edit'){editNode(node.id);return}
      if(action==='child'||action==='sibling'){startMind(action==='sibling'&&node.parentId!==null?'sibling':'child',{x:node.x+node.width+70,y:node.y},node.id);return}
      if(action==='fold'){foldMind(node.id);return}
      if(action==='move'||action==='connect'){setTargetMode(action==='move'?'move':'connect');return}
      if(action==='organize'){mindCommand(mindOrganize(scene.nodes,node.id));return}
      if(action==='focus'){fitNodes([node,...mindDescendants(scene.nodes,node.id)]);return}
      if(action==='up'||action==='down'){mindCommand(mindReorder(scene.nodes,node.id,action==='up'?-1:1));return}
      if(action==='delete'){
        const desc=mindDescendants(scene.nodes,node.id)
        if(!desc.length&&node.parentId!==null){void scene.execute({changes:mindDelete(scene.nodes,node.id,'branch')}).then(ok=>{if(ok){scene.setSelected(node.parentId);if(node.parentId)focusNode(node.parentId)}});return}
        const ids=new Set([node.id,...desc.map(n=>n.id)])
        const count=(set:Set<string>)=>scene.edges.filter(e=>edgeNodeIds(e).some(id=>set.has(id))).length
        setDeletePrompt({node,descendants:desc.length,branchEdges:count(ids),promoteEdges:count(new Set([node.id])),boardRevision:currentBoard.revision})
      }
    })
  }
  async function confirmDelete(strategy:'promote'|'branch'){
    const prompt=deletePrompt
    if(!prompt||scene.locked())return
    if(currentBoard.revision!==prompt.boardRevision||scene.nodes.find(n=>n.id===prompt.node.id)?.revision!==prompt.node.revision){
      setNotice('导图已改变，请重新检查删除范围。');setDeletePrompt(null);return
    }
    try{
      const changes=mindDelete(scene.nodes,prompt.node.id,strategy)
      setDeletePrompt(null)
      if(await scene.execute({changes})){scene.setSelected(prompt.node.parentId);if(prompt.node.parentId)focusNode(prompt.node.parentId)}
    }catch(e){setNotice(canvasErrorMessage(e));setDeletePrompt(null)}
  }
  function confirmTarget(id:string,placement:'child'|'before'|'after'){
    const node=selectedNode();if(!node||locked())return
    if(targetMode==='move'&&node.kind==='mind')safeMind(()=>{mindCommand(mindReparent(scene.nodes,node.id,id,placement));setTargetMode(null);focusNode(node.id)})
    else if(targetMode==='connect'){const edge=createEdge(board.id,{kind:'node',nodeId:node.id,anchor:'auto'},{kind:'node',nodeId:id,anchor:'auto'});void patchEdge(edge).then(ok=>{if(ok){setTargetMode(null);selectEdge(edge.id)}})}
  }
  function selectedNode(){return scene.nodes.find(n=>n.id===scene.selected)}
  function create(action:NodeGesture) {
    if(locked())return
    showHelp(false)
    if(action.type==='create'){
      if(action.kind==='mind'){if(hitNode(inputNodes,{x:action.box.x,y:action.box.y},viewport.getView().scale)){setNotice('请在空白处创建新的导图中心。');return};startMind('root',{x:action.box.x,y:action.box.y});return}
      const kind=action.kind==='text'||action.kind==='note'?action.kind:'shape'
      let node=createNode(kind,board.id,action.box,topZ())
      if(node.kind==='shape')node={...node,shape:action.kind as 'rectangle'|'ellipse'|'diamond'}
      setTool('select');setShapeMenu(false);select(node.id)
      if(node.kind==='text'||node.kind==='note')scene.begin(node,true)
      else void scene.execute({changes:[{before:null,after:node}]})
    }else {
      const old=scene.nodes.find(n=>n.id===action.id)
      if(!old||old.revision!==action.node.revision)return
      if(old.kind==='mind'){
        safeMind(()=>{
          if(old.parentId===null)mindCommand(mindMoveRoot(scene.nodes,old.id,{x:action.box.x,y:action.box.y}))
          else if(action.type==='move'&&action.targetId)mindCommand(mindReparent(scene.nodes,old.id,action.targetId,action.placement??'child'))
          else setNotice('请选择同一棵导图中的有效目标，释放到空白不会断开分支。')
        })
        return
      }
      if(action.type==='resize'&&action.stroke&&old.kind==='stroke'){strokeEditor.write(old,action.stroke);return}
      patch({...old,...action.box})
    }
  }
  function editNode(id:string){
    if(locked()||!v4.index.editableNodeIds.has(id))return
    const k=v4.index.nodeKeys.get(id);if(k&&v4.enterGroup(k))return
    const node=scene.nodes.find(n=>n.id===id);if(node?.kind==='geometry'){setProperties(true);return}if(node&&node.kind!=='image'&&node.kind!=='stroke'){setProperties(false);setMenu(false);scene.begin(node)}
  }
  function fitText(node:CanvasNode):CanvasNode {
    if(node.kind!=='text'&&node.kind!=='note')return node
    const el=document.createElement('div')
    Object.assign(el.style,{position:'fixed',visibility:'hidden',pointerEvents:'none',width:Math.max(1,node.width)+'px',fontFamily:'inherit',fontSize:node.fontSize+'px',lineHeight:'1.4',fontWeight:node.kind==='text'&&node.bold?'700':'400',whiteSpace:'pre-wrap',overflowWrap:'anywhere',boxSizing:'border-box',padding:node.kind==='note'?'15px':'4px'})
    el.textContent=node.text+'\n';document.body.append(el)
    const measured=el.getBoundingClientRect().height
    el.remove()
    return {...node,height:Math.max(node.kind==='note'?node.height:30,Math.ceil(measured))}
  }
  function patch(next:CanvasNode) {
    if(locked())return
    const old=scene.nodes.find(n=>n.id===next.id)
    if(!old||!v4.index.editableNodeIds.has(next.id))return
    if(old.kind!=='image'&&(old.width!==next.width||('fontSize'in old&&'fontSize'in next&&old.fontSize!==next.fontSize)||('bold'in old&&'bold'in next&&old.bold!==next.bold)))next=fitText(next)
    void scene.execute({changes:[{before:old,after:next}]})
  }
  async function nodeAction(action:NodeAction){
    const node=selectedNode();if(!node||locked())return
    if(action==='connect'&&node.kind!=='stroke'){setTargetMode('connect');return}
    if(node.kind==='mind'){if(action==='delete')mindAction('delete');return}
    if(action==='edit'){editNode(node.id);return}
    if(action==='delete'){v4.runAction('delete');return}
    if(action==='copy'){v4.runAction('copy');return}
    if(action==='front'||action==='back'){
      const z=action==='front'?topZ():Math.min(1,...scene.nodes.map(n=>n.z))-1
      patch({...node,z});return
    }
    if(action==='ratio'&&node.kind==='image'){
      actionLock.current=true;setRatioBusy(true)
      try{const asset=await loadAsset(node.assetId,node.boardId,session.board.lifecycle);actionLock.current=false; if(!retired.current){const scale=Math.min(node.width/asset.width,100000/Math.max(asset.width,asset.height));patch({...node,width:asset.width*scale,height:asset.height*scale})}}
      catch(e){setNotice(canvasErrorMessage(e))}
      finally{actionLock.current=false;setRatioBusy(false)}
    }
  }
  function activate(next:CanvasTool) {
    if(nav.temporary){setNotice('当前为导图临时展开预览，关闭板内搜索后可继续编辑。');return}
    if(helpOpen&&next!=='select'&&next!=='hand'&&!locked())showHelp(false)
    if(strokeEditor.dirty())strokeEditor.cancel()
    if(brush.mode)brush.clear()
    if(next==='geometry'){
      if(locked())return
      if(tool!=='geometry')select(null)
      setNotice('');precise.cancel();precise.setOpen(!precise.open);setTool('geometry');setShapeMenu(false);setProperties(false);setMenu(false);v4.setPanel(false);showHelp(false);viewport.surfaceRef.current?.focus({preventScroll:true});return
    }
    if(precise.dirty())precise.cancel()
    precise.setOpen(false)
    if(ink.active())viewport.cancelGesture()
    ink.clearHint()
    if(next==='pen'||next==='eraser'){
      if(retired.current||scene.edit||edgeEdit||deletePrompt||v4.confirmation)return
      if(tool===next)ink.setCollapsed(!ink.collapsed);else ink.setCollapsed(false)
      v4.setPanel(false);select(null);setShapeMenu(false);setProperties(false);setMenu(false);setTool(next);viewport.surfaceRef.current?.focus({preventScroll:true});return
    }
    if(next==='image'){
      if(locked())return
      imageAt.current=null;fileInput.current?.click();setTool('select');return
    }
    if(next==='rectangle'){setShapeMenu(v=>!v);return}
    setTool(next);setShapeMenu(false);viewport.surfaceRef.current?.focus()
  }
  function key(event:KeyboardEvent):boolean {
    if(editable(event.target)||event.isComposing||event.keyCode===229)return false
    if(precise.keyboard(event))return true
    if(event.key==='Escape'){setShapeMenu(false);if(menu){setMenu(false);return true}if(properties){setProperties(false);return true}return false}
    if(event.ctrlKey||event.metaKey){
      if(event.altKey)return false
      if(event.key.toLowerCase()==='f'){nav.toggleSearch();return true}
      if(event.key.toLowerCase()==='z'||event.key.toLowerCase()==='y'){
        if(!locked()){if(event.shiftKey||event.key.toLowerCase()==='y')void scene.redo();else void scene.undo()}return true
      }
      const k=event.key.toLowerCase()
      if(k==='a'&&tool==='select'){if(!locked())v4.choose(v4.index.selectable);return true}
      if(k==='g'&&tool==='select'){if(!locked())v4.runAction(event.shiftKey?'ungroup':'group');return true}
      if(k==='d'){if(v4.composite||scene.selectedEdge||selectedNode()?.kind==='mind'&&selectedNode()?.id===v4.keys[0]?.slice(5))v4.runAction('copy');else void nodeAction('copy');return true}
      return false
    }
    if(event.altKey)return false
    if(v4.composite||scene.selectedEdge){
      if(v4.composite&&(event.key==='Delete'||event.key==='Backspace')){v4.runAction('delete');return true}
      if(event.key.startsWith('Arrow')){const d=event.shiftKey?10:1;v4.nudge({x:event.key==='ArrowRight'?d:event.key==='ArrowLeft'?-d:0,y:event.key==='ArrowDown'?d:event.key==='ArrowUp'?-d:0});return true}
      if(v4.composite&&event.key==='Enter'&&v4.keys.length===1){v4.enterGroup(v4.keys[0]);return true}
    }
    const edge=selectedEdge()
    if(event.key==='Delete'||event.key==='Backspace'){if(edge)void deleteEdge();else void nodeAction('delete');return true}
    if(edge&&(event.key==='Enter'||event.key==='F2')){editEdge(edge.id);return true}
    const chosen=selectedNode()
    if(chosen?.kind==='mind'&&tool==='select'){
      if(event.key==='Tab'&&!event.shiftKey){mindAction('child');return true}
      if(event.key==='Enter'){mindAction('sibling');return true}
      if(event.key==='F2'){mindAction('edit');return true}
    }
    if(chosen&&tool==='select'&&['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)){
      const d=event.shiftKey?10:1
      const pos=moveBox(chosen,{x:event.key==='ArrowRight'?d:event.key==='ArrowLeft'?-d:0,y:event.key==='ArrowDown'?d:event.key==='ArrowUp'?-d:0})
      if(chosen.kind==='mind'){if(chosen.parentId===null)safeMind(()=>mindCommand(mindMoveRoot(scene.nodes,chosen.id,pos)));else if(event.key==='ArrowUp'||event.key==='ArrowDown')safeMind(()=>mindCommand(mindReorder(scene.nodes,chosen.id,event.key==='ArrowUp'?-1:1)))}
      else v4.nudge({x:pos.x-chosen.x,y:pos.y-chosen.y})
      return true
    }
    const shortcut:Record<string,CanvasTool>={b:'pen',e:'eraser',v:'select',h:'hand',t:'text',n:'note',s:'rectangle',i:'image',l:'line',m:'mind'}
    const next=shortcut[event.key.toLowerCase()];if(next){activate(next);return true}
    return false
  }
  const reportAction = useCallback((error: unknown) => setNotice(canvasErrorMessage(error)), [])
  const viewport = useCanvasViewport({ onInputError: reportAction, initialView: session.view, onChange: changed, onCommit: commit,
    elements:{
      menuAt:(p,w,e):boolean=>quick.open(p,w,'pointer',e),keyboardMenu:():boolean=>quick.openFrom('keyboard'),strokeResize:strokeEditor.options,paint:{active:()=>brush.active,apply:brush.target,hover:brush.hover},precision:precise.input,ink:ink.input,selection:v4.input,getTool:()=>nav.temporary?'hand':tool,getSelected:()=>scene.selected,nodes:()=>v4.editableNodes,onSelect:select,commit:create,edit:editNode,keyboard:key,edges:()=>v4.editableEdges,getSelectedEdge:()=>scene.selectedEdge,onSelectEdge:selectEdge,commitEdge,editEdge,onEdgeError:setNotice,edgeContextMenu:id=>selectEdge(id),
      canStart:()=>!locked()&&!strokeEditor.dirty(),contextMenu:(id)=>{select(id);if(id)setMenu(true)},escape:()=>{if(quick.menu){quick.close();return true}if(strokeEditor.dirty()){strokeEditor.cancel();return true}if(brush.mode){brush.clear();setNotice('');return true}if(precise.dirty()||precise.open){precise.cancel();precise.setOpen(false);return true}if(tool==='geometry'){setTool('select');return true}if(ink.hint){ink.clearHint();return true}if(nav.escape())return true;if((tool==='pen'||tool==='eraser')&&!ink.collapsed){ink.setCollapsed(true);return true}if(v4.panel){v4.setPanel(false);return true}if(v4.exitScope())return true;if(menu||properties||shapeMenu||targetMode){setMenu(false);setProperties(false);setShapeMenu(false);setTargetMode(null);return true}if(focusMode.focused){focusMode.exit();return true}if(v4.keys.length||scene.selected||scene.selectedEdge){select(null);viewport.surfaceRef.current?.focus({preventScroll:true});return true}return false}
    }})
  const navigationScene=useMemo(()=>({nodes:scene.state?.nodes??[],edges:scene.state?.edges??[],groups:scene.state?.groups??[]}),
    [scene.state?.nodes,scene.state?.edges,scene.state?.groups])
  function navigationBlocked(){return contentBusy()||precise.dirty()||strokeEditor.dirty()||viewport.gestureActive||!!fileDialog||exportBusy||!!quick.confirm}
  const nav=useCanvasNavigation({scene:navigationScene,viewport,blocked:navigationBlocked,notice:setNotice,
    prepare:()=>{quick.close(false);v4.exitScope();v4.choose([]);v4.setPanel(false);setTool('select');setProperties(false);setMenu(false);setTargetMode(null);setShapeMenu(false);precise.setOpen(false);brush.clear();ink.clearHint();showHelp(false)},
    onHit:(hit,temporary)=>{setProperties(false);setMenu(false);setTargetMode(null);if(temporary||hit.hidden){v4.choose([]);return}
      if(hit.kind==='edge')v4.pickEdge(hit.id);else v4.pickNode(hit.id)},
    focus:()=>viewport.surfaceRef.current?.focus({preventScroll:true})})
  useLayoutEffect(()=>{ink.updateViewport(viewport.view,viewport.size)})
  useLayoutEffect(()=>{importViewport.current={size:viewport.size,view:viewport.view}},[viewport.size,viewport.view])
  useLayoutEffect(()=>{
    const id=focusAfterEdit.current
    if(!id||scene.state?.busy||scene.edit)return
    const element=viewport.surfaceRef.current?.querySelector<HTMLElement>('[data-canvas-node-id="'+CSS.escape(id)+'"].canvas-node')
    if(!element)return
    focusAfterEdit.current=null;element.focus({preventScroll:true})
    const box=element.getBoundingClientRect(),surface=viewport.surfaceRef.current?.getBoundingClientRect()
    if(surface&&(box.left<surface.left+8||box.right>surface.right-8||box.top<surface.top+64||box.bottom>surface.bottom-8)){
      const n=scene.nodes.find(n=>n.id===id);if(n)viewport.centerOn({x:n.x+n.width/2,y:n.y+n.height/2})
    }
  })
  const editorViewport=useRef(viewport)
  useLayoutEffect(()=>{editorViewport.current=viewport})
  const editId=scene.edit?.node.id
  const editPosition=scene.edit?.node
  useLayoutEffect(()=>{
    const surface=editorViewport.current.surfaceRef.current
    const root=surface?.closest<HTMLElement>('.canvas-editor')
    const hud=root?.querySelector<HTMLElement>('.canvas-hud')
    const actions=root?.querySelector<HTMLElement>('.canvas-edit-actions')
    if(!editId||!editPosition||!surface||!root||!hud||!actions)return
    let frame:number|undefined
    const reveal=()=>{
      frame=undefined
      const v=editorViewport.current, view=v.getView()
      // Visual viewport events can fire before ResizeObserver / the next React
      // frame. Use the actual current surface rectangle, not frame.size.
      const rect=surface.getBoundingClientRect(), visual=window.visualViewport
      if(!rect.width||!rect.height)return
      const visualTop=visual?.offsetTop??0
      const visualBottom=visualTop+(visual?.height??innerHeight)
      root.style.setProperty('--canvas-keyboard-inset',Math.max(0,rect.bottom-visualBottom)+'px')
      const top=Math.max(rect.top,visualTop,hud.getBoundingClientRect().bottom)+8-rect.top
      const bottom=Math.min(rect.bottom,visualBottom,actions.getBoundingClientRect().top)-8-rect.top
      const available=Math.max(24,bottom-top)
      // Cap only the textarea's scroll viewport. The object's stored box and
      // wrapping width remain untouched, and long drafts remain scrollable.
      root.style.setProperty('--canvas-editor-max-height',Math.max(24,available/view.scale)+'px')
      const start=worldToScreen({x:editPosition.x,y:editPosition.y},view,rect)
      if(!start)return
      const editHeight=Math.min(editPosition.height*view.scale,available)
      const editWidth=Math.min(editPosition.width*view.scale,Math.max(1,rect.width-16))
      const x=Math.max(8,Math.min(rect.width-8-editWidth,start.x))
      const y=Math.max(top,Math.min(Math.max(top,bottom-editHeight),start.y))
      if(Math.abs(x-start.x)>.5||Math.abs(y-start.y)>.5)
        v.centerOn({x:editPosition.x-(x-rect.width/2)/view.scale,y:editPosition.y-(y-rect.height/2)/view.scale})
    }
    const schedule=()=>{if(frame===undefined)frame=requestAnimationFrame(reveal)}
    const observer=new ResizeObserver(schedule)
    observer.observe(surface);observer.observe(hud);observer.observe(actions)
    window.visualViewport?.addEventListener('resize',schedule)
    window.visualViewport?.addEventListener('scroll',schedule)
    // The editor and controls have mounted in this layout effect.
    reveal()
    return()=>{
      observer.disconnect()
      if(frame!==undefined)cancelAnimationFrame(frame)
      window.visualViewport?.removeEventListener('resize',schedule)
      window.visualViewport?.removeEventListener('scroll',schedule)
      root.style.removeProperty('--canvas-keyboard-inset')
      root.style.removeProperty('--canvas-editor-max-height')
    }
    // Only reattach when entering a different editor; typing must not pan the board.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[editId])
  function freeze(reason:string, foreign?:TextDraft) {
    if(retired.current)return
    retired.current=true
    const dirtyView=!!saver.current?.dirty()
    saver.current?.dispose();saver.current=null
    const {edit,pending,unfinished}=scene.interrupt()
    const files=imports.interrupt().filter((file,i,all)=>all.indexOf(file)===i)
      .map(file=>({name:file.name||'待导入图片',blob:file as Blob}))
    const recovery:Recovery={reason,fields:[],files}
    const field=(label:string,value:string)=>recovery.fields.push({label,value})
    // The observer may invalidate the session before the initial scene load
    // has had time to rehydrate this tab's persisted text.
    let draft=foreign
    if(!edit&&!draft){
      try { draft=loadTextDraft(session.board.id)??undefined }
      catch { field('草稿读取提示','无法访问本标签页的正文草稿；不要清除站点数据。') }
    }
    // A browser IME may display a composition before React has received an
    // input event. Keep the text actually visible when the editor is interrupted.
    const root=viewport.surfaceRef.current?.closest('.canvas-editor')
    const visibleText=root?.querySelector<HTMLTextAreaElement>('.canvas-object-editor')?.value
    if(edit||draft)field('未提交的正文',visibleText??(edit??draft)!.text)
    const visibleName=root?.querySelector<HTMLInputElement>('.canvas-name-form input')?.value
    if(name.dirty||(name.editing&&visibleName!==undefined&&visibleName!==name.editing.title))
      field('未提交的画布名称',visibleName??name.draft)
    if(edgeEdit)field('未提交的连线标签',root?.querySelector<HTMLTextAreaElement>('.canvas-edge-label-edit textarea')?.value??edgeEdit.text)
    // Uncontrolled property inputs have their own draft until blur.
    const properties=root?.querySelector('.canvas-property-panel')
    properties?.querySelectorAll<HTMLInputElement|HTMLTextAreaElement>('input:not([type=checkbox]),textarea').forEach(input=>{
      if(input.value!==input.defaultValue)field('未提交的'+(input.getAttribute('aria-label')??'对象属性'),input.value)
    })
    const inkDraft=ink.serialize();if(inkDraft)field('未确认的手写草稿',inkDraft)
    if(pending){
      field('未确认的对象或连线变更',JSON.stringify({changes:pending.changes,edgeChanges:pending.edgeChanges,groupChanges:pending.groupChanges},null,2))
      for(const asset of pending.assets??[]){
        const node=pending.changes.find(c=>c.after?.kind==='image'&&c.after.assetId===asset.id)?.after
        const name=node?.kind==='image'&&node.alt?node.alt:'待导入图片'
        const blob=pending.sourceFile??asset.blob
        if(!files.some(f=>f.blob===blob))files.push({name:pending.sourceFile?.name||name,blob})
      }
    }else if(unfinished)field('操作状态','有一项操作尚未收到保存确认。请在重新打开画布后核对。')
    const inkEditDraft=strokeEditor.serialize();if(inkEditDraft)field('未完成的笔迹属性调整',inkEditDraft)
    const preciseDraft=precise.serialize();if(preciseDraft)field('未完成的几何编辑',preciseDraft)
    const gesture=viewport.getGesture()
    if(gesture)field('未确认的拖动',JSON.stringify(gesture,null,2))
    if(dirtyView)field('未保存的视角',JSON.stringify(viewport.getView()))
    if (lastBoard() === session.board.id) rememberBoard(null)
    onInvalid(recovery)
  }
  const [watchAttempt,retryWatch]=useState(0)
  const [watchError,setWatchError]=useState('')
  useLayoutEffect(()=>{
    let live=true
    const stop=subscribeBoard(session.board.id,latest=>{
      if(!live||retired.current)return
      if(!latest)onExpired('已永久删除或不再存在')
      else if(latest.deletedAt!==undefined)onExpired('已在其他页面移入回收站')
      else if(latest.lifecycle!==session.board.lifecycle)onExpired('已被移除后恢复，请从列表重新打开')
      else setWatchError('')
    },e=>{if(live&&!retired.current)setWatchError(canvasErrorMessage(e))})
    return ()=>{live=false;stop()}
  },[session.board.id,session.board.lifecycle,onExpired,watchAttempt])
  const fileState=useLive(()=>({
    draft:strokeEditor.dirty()||precise.dirty()||!!name.editing||!!scene.edit||!!edgeEdit||!!deletePrompt||!!v4.confirmation||viewport.gestureActive||ink.active(),
    pending:!!scene.snapshot()?.busy||ink.dirty()||imports.locked()||actionLock.current,
    error:!!ink.localError||!!scene.snapshot()?.error||!!scene.readError,
  }))
  async function startExport(kind:'work'|'archive'){
    if(nav.temporary){setNotice('请先关闭导图临时展开预览，再导出原始画布。');return}
    if(preparing.current||fileDialog)return
    const op=new AbortController();preparing.current=op;setExportBusy(true)
    try{
      if(fileState().draft)throw new Error('请先完成或取消当前编辑，再导出画布。')
      const started=Date.now()
      for(;;){
        const state=fileState()
        if(op.signal.aborted||retired.current||!saver.current)return
        if(state.error)throw new Error('尚有未保存的操作，请先处理保存错误再导出。')
        if(!state.pending)break
        if(Date.now()-started>15000)throw new Error('仍在保存，请在操作完成后重新导出。')
        await new Promise(resolve=>setTimeout(resolve,35))
      }
      if(!await saver.current?.flush())throw new Error('视角保存未完成，请重试后再导出。')
      const b=scene.snapshot()?.board,surface=viewport.surfaceRef.current
      if(op.signal.aborted||!b||!surface||retired.current)return
      setNotice('');setFileDialog({kind,board:b,keys:[...v4.keys],view:{...viewport.getView()},surface})
    }catch(e){if(!retired.current)setNotice(e instanceof Error?e.message:'暂时无法导出，请重试。')}
    finally{if(preparing.current===op){preparing.current=null;setExportBusy(false)}}
  }
  function cancelPreparing(){preparing.current?.abort();preparing.current=null;setExportBusy(false);requestAnimationFrame(()=> (focusMode.focused?focusExportTrigger.current:exportTrigger.current)?.focus({preventScroll:true}))}
  function endExport(){setFileDialog(null);requestAnimationFrame(()=> (focusMode.focused?focusExportTrigger.current:exportTrigger.current)?.focus({preventScroll:true}))}
  function canLeave() {
    if(quick.confirm){setNotice('请先确认或取消剪切。');return false}
    if(fileDialog||preparing.current)return false
    if (name.blocked()) { setNotice('名称尚未保存。请先确认、取消或处理名称冲突，再离开画布。'); return false }
    if(edgeEdit){setNotice('连线标签仍未提交，请完成或取消。');return false}
    if(deletePrompt||v4.confirmation){setNotice('请先完成或取消删除确认。');return false}
    if(scene.edit){scene.flushDraft();setNotice('正文仍是草稿，请完成或取消编辑后离开。');return false}
    if(strokeEditor.dirty()||precise.dirty()||ink.dirty()||scene.hasUnsaved()||!!edgeEdit||!!deletePrompt||!!v4.confirmation||imports.locked()||actionLock.current||viewport.gestureActive){setNotice('画布仍有未保存内容或进行中的操作。请完成保存、重试或明确取消后离开。');return false}
    if (saver.current?.dirty()) {setNotice('正在保护尚未保存的视角。保存后请再次离开；若保存失败，可点击重试。');void saver.current.flush();return false}
    return true
  }
  useCanvasGuard(registerLeaveGuard, () => !!quick.confirm || !!preparing.current || strokeEditor.dirty() || precise.dirty() || ink.dirty() || name.blocked() || !!saver.current?.dirty()||scene.hasUnsaved()||!!edgeEdit||!!deletePrompt||!!v4.confirmation||imports.locked()||actionLock.current||viewport.gestureActive, canLeave)
  const saveFailed = !!ink.localError || save === 'failed' || !!name.error||!!scene.state?.error
  const isSaving = ink.count>0 || name.busy || save === 'saving'||!!scene.state?.busy||imports.busy
  const status = saveFailed ? '保存失败' : isSaving ? '保存中' : scene.readError?'读取失败':!scene.state?'读取中': name.dirty ? '名称待确认' : scene.edit?(scene.draftBusy?'草稿保存中':'正文待提交') : edgeEdit?'标签待提交':'已保存'
  const baseUiLocked=ink.count>0||!!v4.confirmation||!scene.state||!!scene.state.busy||!!scene.state.error||!!scene.edit||!!edgeEdit||!!deletePrompt||name.busy||!!name.editing||imports.busy||ratioBusy
  const uiLocked=nav.temporary||baseUiLocked
  const navigationDisabled=baseUiLocked||viewport.gestureActive||!!fileDialog||exportBusy||!!quick.confirm||!!strokeEditor.preview||!!precise.frame.active
  const selectLive=useLive(select),editLive=useLive(editNode),textLive=useLive(scene.changeText),commitLive=useLive(()=>void commitEditor()),cancelLive=useLive(scene.cancelEdit)
  const preview=viewport.preview
  const rootMove=preview?.type==='move'&&preview.node.kind==='mind'&&preview.node.parentId===null?preview:null
  const previewRoot=rootMove?.node??null
  const movingIds=useMemo(()=>previewRoot?new Set([previewRoot.id,...mindDescendants(graphNodes,previewRoot.id).map(n=>n.id)]):null,[previewRoot,graphNodes])
  const movePreviewNodes=preview&&preview.type!=='create'?inputNodes.map(n=>movingIds?.has(n.id)&&previewRoot?{...n,x:n.x+preview.box.x-previewRoot.x,y:n.y+preview.box.y-previewRoot.y}:n.id===preview.id&&n.kind!=='mind'?preview.stroke??{...n,...preview.box}:n):v4.previewNodes
  const precisionChanges=precise.frame.transform,editedGeometry=precise.frame.active?.type==='edit'?precise.frame.preview:null
  const editedStroke=strokeEditor.preview
  const previewNodes=useMemo(()=>{if(!precisionChanges&&!editedGeometry&&!editedStroke)return movePreviewNodes
    const mapped=new Map(precisionChanges?.changes.map(({after})=>[after?.id,after]))
    if(editedGeometry)mapped.set(editedGeometry.id,editedGeometry)
    if(editedStroke)mapped.set(editedStroke.id,editedStroke)
    return movePreviewNodes.map(n=>mapped.get(n.id)??n)
  },[movePreviewNodes,precisionChanges,editedGeometry,editedStroke])
  const previewEdges=useMemo(()=>{const list=precisionChanges?.edgeChanges;if(!list?.length)return v4.previewEdges
    const byId=new Map(list.map(({after})=>[after?.id,after]));return v4.previewEdges.map(e=>byId.get(e.id)??e)
  },[v4.previewEdges,precisionChanges])
  const transformArea=(()=>{
    if(!precisionChanges||!v4.composite)return null
    const box={left:Infinity,top:Infinity,right:-Infinity,bottom:-Infinity}
    const grow=(b:typeof box)=>{box.left=Math.min(box.left,b.left);box.top=Math.min(box.top,b.top);box.right=Math.max(box.right,b.right);box.bottom=Math.max(box.bottom,b.bottom)}
    for(const change of precisionChanges.changes){const n=change.after;if(n&&v4.index.visibleNodeIds.has(n.id))grow(worldBox(n))}
    const edgeIds=new Set(v4.keys.flatMap(k=>v4.index.units.get(k)?.edgeIds??[]))
    if(edgeIds.size){const nMap=new Map(previewNodes.map(n=>[n.id,n]));for(const e of previewEdges)if(edgeIds.has(e.id)&&v4.index.visibleEdgeIds.has(e.id)){const g=edgeGeometry(e,nMap,viewport.view.scale);if(g)grow(g.bounds)}}
    return Number.isFinite(box.left)?box:null
  })()
  const treeLines=useMemo(()=>{
    const d=v4.move
    const shifted=d?graphNodes.map(n=>d.ids.has(n.id)?{...n,x:n.x+d.d.x,y:n.y+d.d.y}:n):movingIds&&rootMove&&previewRoot?graphNodes.map(n=>movingIds.has(n.id)?{...n,x:n.x+rootMove.box.x-previewRoot.x,y:n.y+rootMove.box.y-previewRoot.y}:n):graphNodes
    return mindTreeLines(shifted).filter(t=>v4.index.visibleNodeIds.has(t.id.slice(5)))
  },[graphNodes,movingIds,rootMove,previewRoot,v4.move,v4.index])
  const chosenEdge=selectedEdge()
  const selectedEdgeGeometry=chosenEdge?edgeGeometry(chosenEdge,previewNodes,viewport.view.scale):null
  const edgeAnchor=selectedEdgeGeometry?worldToScreen(selectedEdgeGeometry.label,viewport.view,viewport.size):null
  const edgeEndpoints=selectedEdgeGeometry?[selectedEdgeGeometry.from,selectedEdgeGeometry.to].flatMap(p=>{const q=worldToScreen(p,viewport.view,viewport.size);return q?[q]:[]}):[]
  const selected=!v4.composite&&v4.index.editableNodeIds.has(scene.selected??'')?previewNodes.find(n=>n.id===scene.selected):undefined
  const keep=new Set([scene.selected,scene.edit?.node.id,preview&&preview.type!=='create'?preview.id:null].filter((x):x is string=>!!x))
  const bounds=visibleBounds(viewport.view,viewport.size)
  // Search reveal uses display-only projection. Durable input/selection and
  // scene command records still use inputNodes/previewNodes, never this graph.
  const renderedNodes=nav.projection?.nodes??previewNodes,renderedEdges=nav.projection?.edges??previewEdges,renderedTrees=nav.projection?.treeLines??treeLines
  const visible=bounds?visibleNodes(renderedNodes,bounds,keep):[...renderedNodes].sort((a,b)=>a.z-b.z||a.id.localeCompare(b.id))
  const selectionTop=selected&&worldToScreen({x:selected.x,y:selected.y},viewport.view,viewport.size)
  const selectionBottom=selected&&worldToScreen({x:selected.x+selected.width,y:selected.y+selected.height},viewport.view,viewport.size)
  const physicalBox=selected&&worldBox(selected)
  const boardTop=physicalBox&&worldToScreen({x:physicalBox.left,y:physicalBox.top},viewport.view,viewport.size)
  const boardBottom=physicalBox&&worldToScreen({x:physicalBox.right,y:physicalBox.bottom},viewport.view,viewport.size)
  const isSelectedVisible=boardTop&&boardBottom&&(selected?.kind==='geometry'&&(selected.geometryKind==='line'||selected.geometryKind==='ray')&&visible.includes(selected)||boardBottom.x>=0&&boardBottom.y>=0&&boardTop.x<=viewport.size.width&&boardTop.y<=viewport.size.height)
  const hiddenCounts=useMemo(()=>new Map(graphNodes.filter((n):n is MindNode=>n.kind==='mind'&&n.collapsed).map(n=>[n.id,mindDescendants(graphNodes,n.id).length])),[graphNodes])
  const foldLive=useLive(foldMind)
  const selectedId=selected?.id
  function resolveTargets(){
    if(!selectedId||!targetMode)return []
    if(targetMode==='connect')return inputNodes.filter(n=>n.id!==selectedId&&n.kind!=='stroke')
    const selected=graphNodes.find(n=>n.id===selectedId)
    if(selected?.kind!=='mind')return []
    const blocked=new Set([selected.id,...mindDescendants(graphNodes,selected.id).map(n=>n.id)])
    const root=mindRoot(graphNodes,selected.id)
    const eligible=new Set(root?[root.id,...mindDescendants(graphNodes,root.id).map(n=>n.id)]:[])
    return inputNodes.filter(n=>n.kind==='mind'&&eligible.has(n.id)&&!blocked.has(n.id))
  }
  const targetNodes=resolveTargets()
  const center=()=>{const v=viewport.getView();return {x:v.cx,y:v.cy}}
  const batchBox=transformArea??v4.area
  const batchTop=batchBox&&worldToScreen({x:batchBox.left,y:batchBox.top},viewport.view,viewport.size)
  const batchBottom=batchBox&&worldToScreen({x:batchBox.right,y:batchBox.bottom},viewport.view,viewport.size)
  const batchBounds=batchTop&&batchBottom&&{left:batchTop.x,top:batchTop.y,right:batchBottom.x,bottom:batchBottom.y}
  const activeKeys=useMemo(()=>new Set(v4.keys),[v4.keys])
  function filesAt(files:File[],p:Point){if(files.length&&!locked()){imports.add(files,p);showHelp(false)}}
  const sampleColor=useLive(async(client:Point,signal:AbortSignal)=>{
    const snapshot=scene.snapshot(),surface=viewport.surfaceRef.current,point=viewport.worldFromClient(client)
    if(!snapshot||!surface||!point||snapshot.busy||snapshot.error||retired.current||strokeEditor.dirty()||precise.dirty()||scene.edit||ink.dirty())
      throw new Error('请先完成或取消当前编辑，再对作品取色。')
    const revision=snapshot.board.contentRevision??snapshot.board.revision
    const color=await sampleArtwork({nodes:snapshot.nodes,edges:snapshot.edges,groups:snapshot.groups},point,viewport.getView().scale,getComputedStyle(surface).backgroundColor,id=>loadAsset(id,board.id,session.board.lifecycle),signal)
    const current=scene.snapshot()
    if(!current||retired.current||(current.board.contentRevision??current.board.revision)!==revision)throw new Error('画布内容已变化，请重新取色。')
    return color
  })
  const focusMode=useCanvasFocus({rootRef:editorRoot,toolbarRef:focusToolbar,surfaceRef:viewport.surfaceRef,enter:()=>{
    if(locked()||precise.dirty()||strokeEditor.dirty()||viewport.gestureActive||!!fileDialog||exportBusy||!!quick.confirm){
      setNotice('请先完成、保存或取消正在进行的操作，再进入沉浸式全屏。');return false
    }
    focusReturn.current={panel:v4.panel,properties,menu,help:helpOpen,shape:shapeMenu,precision:precise.open,inkCollapsed:ink.collapsed,navSearch:nav.searchOpen,navMini:nav.miniOpen,tool,node:scene.selected,edge:scene.selectedEdge}
    v4.setPanel(false);setProperties(false);setMenu(false);setTargetMode(null);setShapeMenu(false);setExportMenu(null);quick.close(false)
    precise.setOpen(false);ink.setCollapsed(true);nav.restorePanels(false,false);hintVisible.current=false;setHelpOpen(false);return true
  },leave:()=>{
    const prior=focusReturn.current;focusReturn.current=null
    if(!prior)return
    v4.setPanel(prior.panel);nav.restorePanels(prior.navSearch,prior.navMini);if(prior.node===scene.selected&&prior.edge===scene.selectedEdge){setProperties(prior.properties);setMenu(prior.menu)}
    hintVisible.current=prior.help;setHelpOpen(prior.help)
    if(prior.tool===tool){setShapeMenu(prior.shape);precise.setOpen(prior.precision);ink.setCollapsed(prior.inkCollapsed)}
  }})
  return <ActionFailure value={reportAction}><CanvasPaletteProvider surfaceRef={viewport.surfaceRef} sample={sampleColor}><section ref={editorRoot} data-focus-mode={focusMode.focused} data-focus-native={focusMode.native} data-navigation-preview={nav.temporary||undefined} onKeyDown={e=>{
    if(!focusMode.focused||e.key!=='Escape'||e.defaultPrevented||e.nativeEvent.isComposing||e.keyCode===229||editable(e.target)||e.target instanceof Element&&e.target.closest('dialog[open]'))return
    if(quick.menu)quick.close()
    else if(exportMenu)setExportMenu(null)
    else if(strokeEditor.dirty())strokeEditor.cancel()
    else if(precise.dirty()||precise.open){precise.cancel();precise.setOpen(false)}
    else if(brush.mode)brush.clear()
    else if(nav.escape()){/* close navigation before leaving focus */}
    else if(menu||properties||shapeMenu||targetMode){setMenu(false);setProperties(false);setShapeMenu(false);setTargetMode(null)}
    else focusMode.exit()
    e.preventDefault();e.stopPropagation()
  }} className="canvas-editor canvas-v2" aria-label="无限画布工作区" data-board-id={board.id} data-rotating={precise.frame.active?.type==='rotate'||undefined} data-tool={tool} data-format-mode={brush.active||undefined} data-canvas-selection-count={v4.keys.length} data-canvas-multiple={!!v4.composite} data-group-scope={v4.scope??undefined} data-editing={!!editId||!!edgeEdit}>
    <div className="canvas-surface" ref={viewport.surfaceRef} tabIndex={0} aria-label="画布交互区" role="region"
      aria-describedby={helpOpen ? 'canvas-gesture-help' : undefined}
      data-panning={viewport.interacting || viewport.spaceHeld} style={viewport.gridStyle}
      onDragOver={e=>{if(!locked()&&e.dataTransfer.types.includes('Files'))e.preventDefault()}}
      onDrop={e=>{e.preventDefault();const p=viewport.worldFromClient({x:e.clientX,y:e.clientY});if(p)filesAt(localImageFiles(e.dataTransfer),p)}}
      onPaste={e=>{if(editable(e.target))return;const files=localImageFiles(e.clipboardData);if(files.length){e.preventDefault();filesAt(files,center())}}}>
      <div className="canvas-world" inert={nav.temporary} style={{ transform: worldTransform(viewport.view, viewport.size) }}>
        <CanvasEdges nodes={renderedNodes} edges={renderedEdges} view={viewport.view} size={viewport.size} preview={nav.temporary?null:viewport.edgePreview} selectedId={scene.selectedEdge} treeLines={renderedTrees}/>
        {visible.map((node,index)=><CanvasElement key={node.id} node={node} clip={node.kind==='geometry'?bounds??undefined:undefined} lifecycle={session.board.lifecycle} layer={index} selected={node.id===scene.selected||!!v4.composite&&activeKeys.has(v4.index.nodeKeys.get(node.id)!)} scale={node.kind==='image'?viewport.view.scale:1} edit={scene.edit?.node.id===node.id?scene.edit:null}
          onSelect={selectLive} onEdit={editLive} onTextChange={textLive} onTextCommit={commitLive} onTextCancel={cancelLive} disabled={nav.temporary||!!scene.state?.busy||!!scene.state?.error} pendingAsset={node.kind==='image'?scene.pendingAssets?.find(a=>a.id===node.assetId):undefined} hiddenCount={nav.projection?.foldedIds.has(node.id)?0:hiddenCounts.get(node.id)} onFold={foldLive} dropTarget={(preview?.type==='move'&&preview.targetId===node.id)||viewport.edgePreview?.snapNodeId===node.id} dropPlacement={preview?.type==='move'&&preview.targetId===node.id?preview.placement:undefined}/>)}
        {bounds&&<GeometryDraft editor={precise} clip={bounds} scale={viewport.view.scale}/>}
        {preview?.type==='create'&&<div className="canvas-create-preview" style={{left:preview.box.x,top:preview.box.y,width:preview.box.width,height:preview.box.height,borderWidth:1/viewport.view.scale}}/>}
      </div>
      {selected&&isSelectedVisible&&selectionTop&&selectionBottom&&!scene.edit&&<div className="canvas-selection-outline" data-plain-text={selected.kind==='text'&&!selected.showBorder&&!selected.showBackground||undefined} data-selection-id={selected.id} data-canvas-node-id={selected.id}
        style={{left:selectionTop.x,top:selectionTop.y,width:selectionBottom.x-selectionTop.x,height:selectionBottom.y-selectionTop.y,transform:nodeCssTransform(selected)}}>
        {(['tl','tr','bl','br','ml','mr'] as const).filter(h=>selected.kind==='mind'||selected.kind==='geometry'?false:selected.kind==='stroke'?!h.startsWith('m')||!strokeEditor.equal:selected.kind==='text'||selected.kind==='note'?h==='ml'||h==='mr':selected.kind==='image'?!h.startsWith('m'):true).map(h=><span key={h} data-canvas-resize={h} data-canvas-node-id={selected.id} className={'canvas-handle handle-'+h}/>)}
      </div>}
      {!nav.temporary&&!scene.edit&&!edgeEdit&&<CanvasEdgeControls nodes={previewNodes} edges={previewEdges} view={viewport.view} size={viewport.size} preview={viewport.edgePreview} selectedId={scene.selectedEdge} selectedNodeId={v4.composite||v4.touch?null:scene.selected} hoverNodeId={v4.composite||v4.touch?null:viewport.hoverNodeId} tool={tool} onSelectEdge={selectEdge}/>}
      {!nav.temporary&&!scene.edit&&tool==='select'&&<PrecisionHandles surfaceRef={viewport.surfaceRef} editor={precise} selected={selected?.kind==='geometry'?selected:undefined} area={physicalBox??transformArea??v4.area} view={viewport.view} size={viewport.size} rotate={!!v4.area&&!v4.mindCount&&(!!selected||!!v4.composite)} disabled={uiLocked}/>}
      {tool==='geometry'&&<PrecisionHandles surfaceRef={viewport.surfaceRef} editor={precise} area={null} view={viewport.view} size={viewport.size} rotate={false} disabled={uiLocked}/>}
      <canvas ref={ink.canvasRef} className="canvas-ink-overlay" aria-hidden="true"/>
      <SearchHighlight nav={nav} view={viewport.view} size={viewport.size}/>
      <CanvasSelectionOverlay view={viewport.view} size={viewport.size} selection={v4.composite?transformArea??v4.area:null} marquee={v4.marquee} guides={v4.guides}/>
    </div>
    {brush.active&&<div ref={brush.cursor} className="ca-brush-cursor" hidden aria-hidden="true"/>}
    <div className="canvas-hud">
      <div className="canvas-top-row">
      <div className="canvas-top-strip canvas-float">
        <Tool label="返回画布列表" action={() => { if (canLeave()) onExit() }}><ArrowLeft /></Tool>
        <div className="canvas-title-slot">{name.editing ? <CanvasNameInput name={name} /> : <CanvasTitleButton board={currentBoard} onClick={() => {if(!locked())name.begin(currentBoard)}} />}</div>
        <div className="canvas-save" data-failed={saveFailed}>
          <span role="status">{status === '已保存' && <Check aria-hidden="true" />}{status}</span>
          {saveFailed && !name.conflict && <Tool label="重试保存" action={() => { if (name.error) void name.act(); if (saver.current?.dirty()) void saver.current.flush();if(scene.state?.error||ink.localError)void retryScene() }}><RotateCw /></Tool>}
        </div>
      </div>
      <div className="canvas-history canvas-float" role="group" aria-label="撤销历史（离开或刷新后清空）">
        <Tool label="撤销" disabled={!scene.state?.canUndo||uiLocked} action={scene.undo}><Undo2/></Tool>
        <Tool label="重做" disabled={!scene.state?.canRedo||uiLocked} action={scene.redo}><Redo2/></Tool>
      </div>
      <div className="canvas-layout-tools canvas-float" inert={nav.temporary} role="group" aria-label="画布排版选项">
        <Tool label="图层" pressed={v4.panel} action={()=>{if(!v4.panel&&(tool==='pen'||tool==='eraser')){if(ink.dirty()){setNotice('当前手写操作尚未保存，请保存或处理后再打开图层。');return}ink.clearHint();ink.setCollapsed(true)}v4.setPanel(!v4.panel)}}><Layers/></Tool>
        <Tool label="多选模式" pressed={v4.touch} action={()=>{setTool('select');v4.setTouch(!v4.touch);viewport.surfaceRef.current?.focus()}}><Scan/></Tool>
        <Tool label="智能吸附" pressed={v4.smart} action={()=>v4.setSmart(!v4.smart)}><Magnet/></Tool>
        <Tool label="网格吸附" pressed={v4.grid} action={()=>v4.setGrid(!v4.grid)}><Grid2X2/></Tool>
        <Tool label="沉浸式全屏" action={focusMode.start} disabled={!scene.state||uiLocked}><Maximize2/></Tool>
      </div>
      <button type="button" className="canvas-export-trigger canvas-float" ref={exportTrigger} aria-label="导出" title="导出" aria-haspopup="menu" aria-expanded={!!exportMenu} disabled={exportBusy||!scene.state} onClick={e=>setExportMenu(exportMenu?null:e.currentTarget)}><Download/><span>导出</span></button></div>
      {v4.scope&&<div className="canvas-group-crumb canvas-float"><button onClick={()=>v4.exitScope()}>返回画布</button><span>／ {v4.groups.find(g=>g.id===v4.scope)?.name} · 组内编辑</span></div>}
      {watchError&&<div className="canvas-message canvas-float" role="alert">无法同步画布状态：{watchError} <button onClick={()=>retryWatch(n=>n+1)}>重试同步</button></div>}
      {scene.readError&&<div className="canvas-message canvas-float" role="alert">{scene.readError}<button onClick={scene.reload}>重试读取画布</button></div>}
      {!!scene.state?.error&&<div className="canvas-message canvas-float canvas-command-error" role="alert">
        {canvasErrorMessage(scene.state.error)}。未确认的操作仍保留。<button onClick={()=>{if(!ink.discard())scene.discard()}}>撤销失败的操作</button>
        <button disabled={!!scene.edit||!!edgeEdit||ink.count>0} onClick={scene.reload}>重新加载画布</button>
      </div>}
      {ink.localError&&<div className="canvas-message canvas-float" role="alert">{ink.localError}<button onClick={()=>ink.discard()}>放弃这次手写操作</button></div>}
      {scene.draftWarning&&<div className="canvas-message canvas-float" role="status">{scene.draftWarning}</div>}
      {saveError && <p className="canvas-message canvas-float" role="alert">{saveError}。当前视角仍保留，请重试保存。</p>}
      {notice && <div className="canvas-message canvas-float" role="status"><span>{notice}</span><Tool label="关闭提示消息" action={() => setNotice('')}><X /></Tool></div>}
      {imports.failures.length>0&&<div className="canvas-image-failures canvas-float" role="alert"><strong>图片导入失败</strong><ul>{imports.failures.map((f,i)=><li key={i}>{f.file.name}：{f.error}</li>)}</ul><button disabled={uiLocked} onClick={imports.retry}>重试导入</button><button onClick={imports.clear}>清除失败提示</button></div>}
    </div>
    {exportMenu&&<BoardMenu anchor={exportMenu} choices={[
      {text:'导出作品',icon:<FileImage/>,action:()=>void startExport('work')},
      {text:'保存可编辑副本',icon:<FileArchive/>,action:()=>void startExport('archive')},
    ]} close={restore=>{const target=exportMenu;setExportMenu(null);if(restore)(target??exportTrigger.current)?.focus({preventScroll:true})}}/>}
    {exportBusy&&<CanvasFileDialog title="准备导出" eyebrow="本地文件" close={cancelPreparing}><div className="cx-transfer" role="status">正在等待内容与视角保存。取消导出不会取消原来的保存。</div></CanvasFileDialog>}
    {fileDialog&&<Suspense fallback={<CanvasFileDialog title="准备文件工具" eyebrow="本地文件" close={endExport}><p className="cx-transfer" role="status">正在打开文件面板…</p></CanvasFileDialog>}>{fileDialog.kind==='work'?
      <CanvasExportDialog board={fileDialog.board} keys={fileDialog.keys} view={fileDialog.view} surface={fileDialog.surface} close={endExport}/>:
      <CanvasTransferDialog board={fileDialog.board} close={endExport}/>}</Suspense>}
    {quick.menu&&<CanvasContextMenu reason={quick.menu.clipReason} entries={quick.entries(quick.menu)} caption={quick.menu.readOnly?'只读对象':quick.menu.keys.length>1?'选区 · '+quick.menu.keys.length+' 项':quick.menu.keys.length?'对象':'空白画布'} hasClip={quick.hasClip} size={viewport.size} point={quick.menu.local} close={quick.close} run={a=>{if(quick.menu)quick.run(quick.menu,a)}}/>}
    {quick.confirm&&<CutConfirm treeCount={quick.confirm.plan.treeCount} crossingCount={quick.confirm.plan.crossingCount} close={quick.cancelCut} run={quick.confirmCut}/>}
    <input hidden ref={fileInput} aria-label="选择本地图片" data-canvas-image-input type="file" accept="image/png,image/jpeg,image/webp" multiple onChange={e=>{const at=imageAt.current??center();imageAt.current=null;filesAt(Array.from(e.target.files??[]),at);e.target.value=''}}/>
    {focusMode.focused&&(!!editId||!!edgeEdit)&&<button type="button" className="canvas-focus-edit-exit canvas-float" aria-label="退出沉浸式全屏" onClick={focusMode.exit}><Minimize2/>退出全屏</button>}
    {focusMode.focused&&saveFailed&&<div className="canvas-focus-save-error canvas-float" role="alert"><span>保存失败{saveError?'：'+saveError:''}</span><Tool label="重试保存" action={()=>{if(name.error)void name.act();if(saver.current?.dirty())void saver.current.flush();if(scene.state?.error||ink.localError)void retryScene()}}><RotateCw/></Tool></div>}
    <div ref={focusToolbar} data-focus-toolbar={focusMode.focused||undefined} className="canvas-tools canvas-float" role="group" aria-label="画布工具" style={focusMode.focused&&focusMode.position?{left:focusMode.position.x,top:focusMode.position.y}:undefined}>
      {focusMode.focused&&<><button type="button" className="canvas-focus-drag" aria-label="拖动浮动工具栏" title="拖动工具栏；方向键移动，Home 归位" onPointerDown={focusMode.down} onPointerMove={focusMode.move} onPointerUp={focusMode.up} onPointerCancel={focusMode.up} onLostPointerCapture={focusMode.up} onKeyDown={focusMode.key}><Grip/></button>
        <button type="button" className="canvas-focus-exit" aria-label="退出沉浸式全屏" title="退出沉浸式全屏 (Esc)" onClick={focusMode.exit}><Minimize2/><span>退出</span></button>
        <span className="canvas-focus-indicator" role="status">{focusMode.native?'系统全屏':'页面专注'}</span>
        <Tool label="撤销" disabled={!scene.state?.canUndo||uiLocked} action={scene.undo}><Undo2/></Tool>
        <Tool label="重做" disabled={!scene.state?.canRedo||uiLocked} action={scene.redo}><Redo2/></Tool>
        <Tool label="缩小" action={()=>viewport.zoomBy(1/1.25)} disabled={viewport.view.scale<=.1}><Minus/></Tool>
        <Tool label="恢复 100% 缩放" action={viewport.resetScale}>{Math.round(viewport.view.scale*100)}%</Tool>
        <Tool label="放大" action={()=>viewport.zoomBy(1.25)} disabled={viewport.view.scale>=4}><Plus/></Tool>
        <Tool label="适应全部" action={()=>fitNodes(renderedNodes,true)}><Maximize/></Tool>
        <NavigationButtons nav={nav} disabled={navigationDisabled}/>
        <button type="button" ref={focusExportTrigger} aria-label="导出" title="导出" aria-haspopup="menu" aria-expanded={!!exportMenu} disabled={exportBusy||!scene.state} onClick={e=>setExportMenu(exportMenu?null:e.currentTarget)}><Download/></button></>}
      <Tool label="画布更多" action={()=>quick.openFrom('more')}><MoreHorizontal/></Tool>
      {toolItems.map(item=><Tool key={item.tool} label={item.label} pressed={item.tool==='rectangle'?['rectangle','ellipse','diamond'].includes(tool):tool===item.tool} action={()=>activate(item.tool)} disabled={!!scene.edit||!scene.state}>{item.icon}</Tool>)}
      {!focusMode.focused&&<button aria-label="操作提示" title="操作提示" aria-expanded={helpOpen} onClick={() => showHelp(!helpOpen)}><CircleHelp /></button>}
      {precise.open&&tool==='geometry'&&<GeometryShelf kind={precise.kind} choose={k=>{precise.choose(k);viewport.surfaceRef.current?.focus({preventScroll:true})}}/>}
      {shapeMenu&&<div className="canvas-shape-menu canvas-float">{(['rectangle','ellipse','diamond'] as const).map((shape,i)=><button key={shape} onClick={()=>{setTool(shape);setShapeMenu(false);viewport.surfaceRef.current?.focus()}}>{['矩形','椭圆','菱形'][i]}</button>)}</div>}
    </div>
    {tool==='geometry'&&!precise.open&&<PrecisionHelp editor={precise}/>}
    {!v4.panel&&(tool==='pen'||tool==='eraser')&&<CanvasInkTools tool={tool} settings={ink.settings} onChange={ink.setting} collapsed={ink.collapsed} onToggle={()=>ink.setCollapsed(!ink.collapsed)} onClose={()=>{ink.setCollapsed(true);viewport.surfaceRef.current?.focus({preventScroll:true})}} onUndo={()=>{if(!locked())void scene.undo()}} canUndo={!uiLocked&&!!scene.state?.canUndo}/>}
    {ink.hint&&(tool==='pen'||tool==='eraser')&&<div className="canvas-ink-recognition canvas-float" role="group" aria-label="手绘规整候选"><span>识别为{ink.hint.shape.kind==='line'?'直线':ink.hint.shape.kind==='rectangle'?'矩形':'椭圆'}</span>{ink.hint.styleLimited&&<small>转换后使用图形的实色线条和支持的线宽；可撤销恢复原笔迹。</small>}<button disabled={uiLocked} onClick={()=>void ink.accept()}>转为图形</button><button onClick={ink.clearHint}>保留手绘</button></div>}
    <div id="canvas-gesture-help" inert={!helpOpen} className="canvas-help canvas-float">
      <p><strong>移动与缩放</strong><br/>选择工具拖空白处框选；Shift 增减对象，Ctrl/⌘+A 全选，Ctrl/⌘+G 编组，Shift+Ctrl/⌘+G 解组。H、空格或中键平移；触屏单指平移，点「多选模式」后可框选。Alt 临时关闭吸附。H 抓手、V 选择、T 文字、N 便签、S 形状、I 图片、L 连线、M 导图；B 画笔、E 橡皮，Esc 取消本次手势。几何绘制支持逐点点击、拖动或在属性栏输入画布单位；Shift 锁定 45°、旋转锁定 15°。折线双击或 Enter 完成，Backspace 回退。选中笔迹后，可在对象属性调笔宽、透明度及平滑，拖选框调大小。右键、Shift+F10、菜单键或「画布更多」打开快捷菜单；在当前画布复制后可粘贴到指定位置。Ctrl/⌘+F 板内搜索，Enter 定位，小地图可跳转并返回。格式刷单击取样一次、双击连续应用，Esc 退出；可选「选择一批」后应用到选区。笔盒可设置仅用笔书写，手指平移，双指缩放。导图节点 Tab 新增子项，Enter 新增同级。滚轮缩放；触控板双指滚动平移、捏合缩放。Shift + 滚轮横移，Ctrl + 滚轮缩放。图片支持本地静态 PNG、JPEG、WebP，单图 20 MiB、3200 万像素以内。撤销历史仅在本次打开时有效。</p>
      <Tool label="关闭操作提示" action={() => showHelp(false)}><X /></Tool>
    </div>
    {brush.source&&brush.mode&&<BrushInfo hoverLabel={brush.hoverLabel} source={brush.source} mode={brush.mode} continuous={brush.continuous} batch={brush.batch} apply={brush.selection} clear={()=>{brush.clear();setNotice('');viewport.surfaceRef.current?.focus({preventScroll:true})}}/>}
    {selected?.kind==='mind'&&properties&&!scene.edit&&<MindAppearance key={selected.id} node={selected} others={inputNodes.filter((n):n is MindNode=>n.kind==='mind'&&v4.index.editableNodeIds.has(n.id))} enabled={!uiLocked} apply={mindAppearance} close={()=>setProperties(false)}/>}
    {selected?.kind==='mind'&&!scene.edit&&isSelectedVisible&&boardTop&&<MindControls brush={brushButton(selected)} properties={properties} onProperties={()=>setProperties(!properties)} node={selected} anchor={boardTop} bottom={boardBottom??undefined} size={viewport.size} menu={menu} onMenu={setMenu} hiddenCount={hiddenCounts.get(selected.id)??0} hasChildren={mindChildren(graphNodes,selected.id).length>0} enabled={!uiLocked} action={mindAction}/>}
    {selected&&selected.kind!=='mind'&&!scene.edit&&isSelectedVisible&&boardTop&&<CanvasSelectionBar brush={brushButton(selected)} anchor={boardTop} bottom={boardBottom??undefined} size={viewport.size} node={selected} enabled={!uiLocked} menu={menu} setMenu={setMenu} panel={properties} setPanel={setProperties} run={nodeAction}/>}
    {selected&&selected.kind!=='mind'&&properties&&!scene.edit&&<CanvasProperties strokeEditor={strokeEditor} key={selected.id} node={selected} enabled={!uiLocked} onPatch={patch} onTransform={transform} onAction={nodeAction} onClose={()=>setProperties(false)}/>}
    {targetMode&&selected&&!scene.edit&&<CanvasTargetPanel key={targetMode+selected.id} kind={targetMode} targets={targetNodes} onClose={()=>setTargetMode(null)} onConfirm={confirmTarget} enabled={!uiLocked}/>}
    {chosenEdge&&edgeAnchor&&!scene.edit&&<EdgeControls brush={brushButton(chosenEdge)} key={chosenEdge.id} edge={chosenEdge} anchor={edgeAnchor} endpoints={edgeEndpoints} size={viewport.size} enabled={!uiLocked} onStyle={v=>void patchEdge(v)} onEdit={()=>editEdge(chosenEdge.id)} onDelete={()=>void deleteEdge()} editing={edgeEdit?.text??null} onLabel={text=>setEdgeEdit(old=>old?{...old,text}:old)} onSubmit={()=>void submitEdge()} onCancel={cancelEdge} editingBusy={!!scene.state?.busy} editingReadOnly={!!scene.state?.busy||!!scene.state?.error}/>}
    {v4.panel&&<CanvasLayerPanel nodes={scene.nodes} edges={scene.edges} groups={v4.groups} selected={v4.keys} locked={uiLocked} onClose={()=>{v4.setPanel(false);viewport.surfaceRef.current?.focus()}} onSelect={v4.layerSelect} onAction={v4.layerAction}/>}
    {v4.composite&&!scene.edit&&!v4.marquee&&!v4.move&&<BatchTransform rotation={v4.keys.length===1&&v4.keys[0].startsWith('group:')?v4.index.groupMap.get(v4.keys[0].slice(6))?.rotation??0:0} open={batchTransform} toggle={()=>setBatchTransform(!batchTransform)} run={transform} reason={v4.mindCount?'导图由自动布局管理，不能旋转或翻转。':''}/>}
    {v4.composite&&batchBounds&&!scene.edit&&!v4.marquee&&!v4.move&&<CanvasBatchBar count={v4.keys.length} group={v4.keys.length===1} mindCount={v4.mindCount} enabled={!uiLocked} canGroup={v4.keys.length>=2&&!v4.scope&&!v4.keys.some(k=>k.startsWith('group:'))} canUngroup={v4.keys.length>0&&v4.keys.every(k=>k.startsWith('group:'))} bounds={batchBounds} size={viewport.size} reasons={v4.reasons} onAction={v4.runAction}/>}
    {v4.confirmation&&<BatchDeleteDialog count={v4.confirmation.count} onConfirm={v4.confirmDelete} onCancel={v4.cancelDelete}/>}
    {deletePrompt&&<MindDeleteDialog prompt={deletePrompt} onClose={()=>{focusNode(deletePrompt.node.id);setDeletePrompt(null)}} onConfirm={strategy=>void confirmDelete(strategy)} busy={!!scene.state?.busy}/>}
    {scene.edit&&<CanvasEditActions onCommit={()=>void commitEditor()} onCancel={scene.cancelEdit} busy={!!scene.state?.busy}/>}
    <div className="canvas-zoom canvas-float" role="group" aria-label="视角控制">
      <Tool label="缩小" action={() => viewport.zoomBy(1 / 1.25)} disabled={viewport.view.scale <= 0.1}><Minus /></Tool>
      <Tool label="恢复 100% 缩放" action={viewport.resetScale}>{Math.round(viewport.view.scale * 100)}%</Tool>
      <Tool label="放大" action={() => viewport.zoomBy(1.25)} disabled={viewport.view.scale >= 4}><Plus /></Tool>
      <Tool label="回到原点" action={viewport.resetOrigin}><Crosshair /></Tool>
      <Tool label="适应全部" action={()=>fitNodes(renderedNodes,true)}><Maximize/></Tool>
      {!focusMode.focused&&<NavigationButtons nav={nav} disabled={navigationDisabled}/>}
    </div>
    {nav.miniOpen&&<CanvasMinimap nav={nav} view={viewport.view} size={viewport.size} disabled={navigationDisabled}/>}
    {nav.searchOpen&&<CanvasSearchPanel nav={nav} disabled={navigationDisabled}/>}
  </section></CanvasPaletteProvider></ActionFailure>
}
