import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, Check, CircleHelp, Crosshair, Hand, Minus, Plus, RotateCw, X, MousePointer2, Type, StickyNote, Shapes, Image as ImageIcon, Undo2, Redo2 } from 'lucide-react'
import { useCanvasGuard } from './useCanvasGuard'
import type { RegisterLeaveGuard } from '../navigation'
import { uniqueKey, type Board, type CanvasView } from './model'
import { canvasErrorMessage, loadAsset } from './storage'
import { createViewSaver } from './viewSaver'
import { useCanvasViewport } from './useCanvasViewport'
import { worldTransform, worldToScreen, visibleBounds, type Point } from './viewport'
import { CanvasNameInput, CanvasTitleButton } from './CanvasName'
import { useCanvasName } from './useCanvasName'
import { useCanvasScene } from './useCanvasScene'
import { CanvasElement, CanvasEditActions } from './CanvasElements'
import { CanvasProperties, CanvasSelectionBar, type NodeAction } from './CanvasProperties'
import { createNode, type CanvasNode, type CanvasAsset } from './nodes'
import type { NodeGesture } from './elementInteraction'
import { moveBox, visibleNodes, type CanvasTool } from './nodeGeometry'
import { useCanvasImports } from './useCanvasImports'
import { imageSizeForView, localImageFiles } from './imageAssets'

export interface CanvasSession { board: Board; view: CanvasView; viewReset: boolean }
const hintKey = 'orbit.canvas.gestureHelpSeen'
function firstHint() { try { return localStorage.getItem(hintKey) !== 'yes' } catch { return true } }
function markHintSeen() { try { localStorage.setItem(hintKey, 'yes') } catch { /* Optional preference. */ } }

function Tool({ label, action, children, disabled, pressed }: { label: string; action: () => void; children: ReactNode; disabled?: boolean; pressed?:boolean }) {
  return <button type="button" aria-label={label} title={label} onClick={action} disabled={disabled} aria-pressed={pressed}>{children}</button>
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
]
export function CanvasWorkspace({ session, editOnOpen, onExit, registerLeaveGuard }: {
  session: CanvasSession; editOnOpen: boolean; onExit: () => void; registerLeaveGuard: RegisterLeaveGuard
}) {
  const [board, setBoard] = useState(session.board)
  const scene=useCanvasScene(session.board)
  const currentBoard=scene.state?.board??board
  const [notice, setNotice] = useState(session.viewReset ? '此画布的视角记录异常，已临时显示原点。移动视角可重新保存，画布本身未被删除。' : '')
  const name = useCanvasName(b=>{setBoard(b);scene.adoptBoard(b)}, copy => {setNotice('已另存为新画布「' + copy.title + '」。原画布未被覆盖，可返回列表打开。');scene.reload()}, editOnOpen ? session.board : null, b=>{setBoard(b);scene.reload()})
  const [helpOpen, setHelpOpen] = useState(firstHint)
  const hintVisible = useRef(helpOpen)
  const showHelp = (value: boolean) => {
    hintVisible.current = value; setHelpOpen(value); if (!value) markHintSeen()
  }
  const [tool,setTool]=useState<CanvasTool>('select')
  const [shapeMenu,setShapeMenu]=useState(false)
  const [properties,setProperties]=useState(false)
  const [menu,setMenu]=useState(false)
  const fileInput=useRef<HTMLInputElement>(null)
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
    })
    saver.current = current
    function background() { if (current.dirty()) void current.flush() }
    function hidden() { if (document.visibilityState === 'hidden') background() }
    window.addEventListener('pagehide', background); document.addEventListener('visibilitychange', hidden)
    return () => {
      mounted = false; current.dispose(); saver.current = null
      window.removeEventListener('pagehide', background); document.removeEventListener('visibilitychange', hidden)
    }
  }, [session.board.id])
  const changed = useCallback((view: CanvasView) => {
    saver.current?.update(view)
    if (hintVisible.current) { hintVisible.current = false; setHelpOpen(false); markHintSeen() }
  }, [])
  const commit = useCallback(() => { if (saver.current?.dirty()) void saver.current.flush() }, [])
  const imports=useCanvasImports(async(image,anchor,file)=>{
    const size=imageSizeForView(image.width,image.height,importViewport.current.size,importViewport.current.view.scale)
    const asset:CanvasAsset={id:uniqueKey(),boardId:board.id,...image}
    const node={...createNode('image',board.id,{x:anchor.x-size.width/2,y:anchor.y-size.height/2,...size},topZ()),assetId:asset.id,alt:file.name.slice(0,200)} as CanvasNode
    scene.setSelected(node.id)
    return scene.execute({changes:[{before:null,after:node}],assets:[asset]})
  })
  function topZ(){return Math.max(0,...scene.nodes.map(n=>n.z))+1}
  function locked(){return scene.locked()||!!scene.edit||name.blocked()||!!name.editing||imports.locked()||actionLock.current}
  function select(id:string|null){if(scene.edit)return;scene.setSelected(id);if(id!==scene.selected){setProperties(false);setMenu(false)}}
  function selectedNode(){return scene.nodes.find(n=>n.id===scene.selected)}
  function create(action:NodeGesture) {
    if(locked())return
    showHelp(false)
    if(action.type==='create'){
      const kind=action.kind==='text'||action.kind==='note'?action.kind:'shape'
      let node=createNode(kind,board.id,action.box,topZ())
      if(node.kind==='shape')node={...node,shape:action.kind as 'rectangle'|'ellipse'|'diamond'}
      setTool('select');setShapeMenu(false);select(node.id)
      if(node.kind==='text'||node.kind==='note')scene.begin(node,true)
      else void scene.execute({changes:[{before:null,after:node}]})
    }else {
      const old=scene.nodes.find(n=>n.id===action.id)
      if(!old||old.revision!==action.node.revision)return
      patch({...old,...action.box})
    }
  }
  function editNode(id:string){
    if(locked())return
    const node=scene.nodes.find(n=>n.id===id);if(node&&node.kind!=='image'){setProperties(false);setMenu(false);scene.begin(node)}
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
    if(!old)return
    if(old.kind!=='image'&&(old.width!==next.width||('fontSize'in old&&'fontSize'in next&&old.fontSize!==next.fontSize)||('bold'in old&&'bold'in next&&old.bold!==next.bold)))next=fitText(next)
    void scene.execute({changes:[{before:old,after:next}]})
  }
  async function nodeAction(action:NodeAction){
    const node=selectedNode();if(!node||locked())return
    if(action==='edit'){editNode(node.id);return}
    if(action==='delete'){if(await scene.execute({changes:[{before:node,after:null}]})){select(null);viewport.surfaceRef.current?.focus()}return}
    if(action==='copy'){
      const copy={...node,id:uniqueKey(),revision:uniqueKey(),...moveBox(node,{x:24,y:24}),z:topZ()}
      if(await scene.execute({changes:[{before:null,after:copy}]}))select(copy.id)
      return
    }
    if(action==='front'||action==='back'){
      const z=action==='front'?topZ():Math.min(1,...scene.nodes.map(n=>n.z))-1
      patch({...node,z});return
    }
    if(action==='ratio'&&node.kind==='image'){
      actionLock.current=true;setRatioBusy(true)
      try{const asset=await loadAsset(node.assetId,node.boardId);actionLock.current=false; if(asset){const scale=Math.min(node.width/asset.width,100000/Math.max(asset.width,asset.height));patch({...node,width:asset.width*scale,height:asset.height*scale})}}
      catch(e){setNotice(canvasErrorMessage(e))}
      finally{actionLock.current=false;setRatioBusy(false)}
    }
  }
  function activate(next:CanvasTool) {
    if(next==='image'){
      if(locked())return
      fileInput.current?.click();setTool('select');return
    }
    if(next==='rectangle'){setShapeMenu(v=>!v);return}
    setTool(next);setShapeMenu(false);viewport.surfaceRef.current?.focus()
  }
  function key(event:KeyboardEvent):boolean {
    if(editable(event.target)||event.isComposing||event.keyCode===229)return false
    if(event.key==='Escape'){setShapeMenu(false);if(menu){setMenu(false);return true}if(properties){setProperties(false);return true}return false}
    if(event.ctrlKey||event.metaKey){
      if(event.altKey)return false
      if(event.key.toLowerCase()==='z'||event.key.toLowerCase()==='y'){
        if(!locked()){if(event.shiftKey||event.key.toLowerCase()==='y')void scene.redo();else void scene.undo()}return true
      }
      if(event.key.toLowerCase()==='d'){void nodeAction('copy');return true}
      return false
    }
    if(event.altKey)return false
    if(event.key==='Delete'||event.key==='Backspace'){void nodeAction('delete');return true}
    const chosen=selectedNode()
    if(chosen&&tool==='select'&&['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)){
      const d=event.shiftKey?10:1
      patch({...chosen,...moveBox(chosen,{x:event.key==='ArrowRight'?d:event.key==='ArrowLeft'?-d:0,y:event.key==='ArrowDown'?d:event.key==='ArrowUp'?-d:0})})
      return true
    }
    const shortcut:Record<string,CanvasTool>={v:'select',h:'hand',t:'text',n:'note',s:'rectangle',i:'image'}
    const next=shortcut[event.key.toLowerCase()];if(next){activate(next);return true}
    return false
  }
  const viewport = useCanvasViewport({ initialView: session.view, onChange: changed, onCommit: commit,
    elements:{
      getTool:()=>tool,getSelected:()=>scene.selected,nodes:()=>scene.nodes,onSelect:select,commit:create,edit:editNode,keyboard:key,
      canStart:()=>!locked(),contextMenu:(id)=>{select(id);if(id)setMenu(true)},escape:()=>{if(menu||properties||shapeMenu){setMenu(false);setProperties(false);setShapeMenu(false);return true}return false}
    }})
  useLayoutEffect(()=>{importViewport.current={size:viewport.size,view:viewport.view}},[viewport.size,viewport.view])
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
  function canLeave() {
    if (name.blocked()) { setNotice('名称尚未保存。请先确认、取消或处理名称冲突，再离开画布。'); return false }
    if(scene.edit){scene.flushDraft();setNotice('正文仍是草稿，请完成或取消编辑后离开。');return false}
    if(scene.hasUnsaved()||imports.locked()||actionLock.current||viewport.gestureActive){setNotice('画布仍有未保存内容或进行中的操作。请完成保存、重试或明确取消后离开。');return false}
    if (saver.current?.dirty()) {setNotice('正在保护尚未保存的视角。保存后请再次离开；若保存失败，可点击重试。');void saver.current.flush();return false}
    return true
  }
  useCanvasGuard(registerLeaveGuard, () => name.blocked() || !!saver.current?.dirty()||scene.hasUnsaved()||imports.locked()||actionLock.current||viewport.gestureActive, canLeave)
  const saveFailed = save === 'failed' || !!name.error||!!scene.state?.error
  const isSaving = name.busy || save === 'saving'||!!scene.state?.busy||imports.busy
  const status = saveFailed ? '保存失败' : isSaving ? '保存中' : scene.readError?'读取失败':!scene.state?'读取中': name.dirty ? '名称待确认' : scene.edit?(scene.draftBusy?'草稿保存中':'正文待提交') : '已保存'
  const uiLocked=!scene.state||!!scene.state.busy||!!scene.state.error||!!scene.edit||name.busy||!!name.editing||imports.busy||ratioBusy
  const selectLive=useLive(select),editLive=useLive(editNode),textLive=useLive(scene.changeText),commitLive=useLive(()=>void scene.commitEdit()),cancelLive=useLive(scene.cancelEdit)
  const preview=viewport.preview
  const previewNodes=preview&&preview.type!=='create'? scene.nodes.map(n=>n.id===preview.id?{...n,...preview.box}:n):scene.nodes
  const selected=previewNodes.find(n=>n.id===scene.selected)
  const keep=new Set([scene.selected,scene.edit?.node.id,preview&&preview.type!=='create'?preview.id:null].filter((x):x is string=>!!x))
  const bounds=visibleBounds(viewport.view,viewport.size)
  const visible=(bounds?visibleNodes(previewNodes,bounds,keep):previewNodes).sort((a,b)=>a.z-b.z||a.id.localeCompare(b.id))
  const selectionTop=selected&&worldToScreen({x:selected.x,y:selected.y},viewport.view,viewport.size)
  const selectionBottom=selected&&worldToScreen({x:selected.x+selected.width,y:selected.y+selected.height},viewport.view,viewport.size)
  const isSelectedVisible=selectionTop&&selectionBottom&&selectionBottom.x>=0&&selectionBottom.y>=0&&selectionTop.x<=viewport.size.width&&selectionTop.y<=viewport.size.height
  const center=()=>{const v=viewport.getView();return {x:v.cx,y:v.cy}}
  function filesAt(files:File[],p:Point){if(files.length&&!locked()){imports.add(files,p);showHelp(false)}}
  return <section className="canvas-editor canvas-v2" aria-label="无限画布工作区" data-board-id={board.id} data-tool={tool} data-editing={!!editId}>
    <div className="canvas-surface" ref={viewport.surfaceRef} tabIndex={0} aria-label="画布交互区" role="region"
      aria-describedby={helpOpen ? 'canvas-gesture-help' : undefined}
      data-panning={viewport.interacting || viewport.spaceHeld} style={viewport.gridStyle}
      onDragOver={e=>{if(!locked()&&e.dataTransfer.types.includes('Files'))e.preventDefault()}}
      onDrop={e=>{e.preventDefault();const p=viewport.worldFromClient({x:e.clientX,y:e.clientY});if(p)filesAt(localImageFiles(e.dataTransfer),p)}}
      onPaste={e=>{if(editable(e.target))return;const files=localImageFiles(e.clipboardData);if(files.length){e.preventDefault();filesAt(files,center())}}}>
      <div className="canvas-world" style={{ transform: worldTransform(viewport.view, viewport.size) }}>
        {visible.map((node,index)=><CanvasElement key={node.id} node={node} layer={index} selected={node.id===scene.selected} scale={node.kind==='image'?viewport.view.scale:1} edit={scene.edit?.node.id===node.id?scene.edit:null}
          onSelect={selectLive} onEdit={editLive} onTextChange={textLive} onTextCommit={commitLive} onTextCancel={cancelLive} disabled={!!scene.state?.busy||!!scene.state?.error} pendingAsset={node.kind==='image'?scene.pendingAssets?.find(a=>a.id===node.assetId):undefined}/>)}
        {preview?.type==='create'&&<div className="canvas-create-preview" style={{left:preview.box.x,top:preview.box.y,width:preview.box.width,height:preview.box.height,borderWidth:1/viewport.view.scale}}/>}
      </div>
      {selected&&isSelectedVisible&&selectionTop&&selectionBottom&&!scene.edit&&<div className="canvas-selection-outline" data-selection-id={selected.id} data-canvas-node-id={selected.id}
        style={{left:selectionTop.x,top:selectionTop.y,width:selectionBottom.x-selectionTop.x,height:selectionBottom.y-selectionTop.y}}>
        {(['tl','tr','bl','br','ml','mr'] as const).filter(h=>selected.kind==='text'||selected.kind==='note'?h==='ml'||h==='mr':selected.kind==='image'?!h.startsWith('m'):true).map(h=><span key={h} data-canvas-resize={h} data-canvas-node-id={selected.id} className={'canvas-handle handle-'+h}/>)}
      </div>}
    </div>
    <div className="canvas-hud">
      <div className="canvas-top-row">
      <div className="canvas-top-strip canvas-float">
        <Tool label="返回画布列表" action={() => { if (canLeave()) onExit() }}><ArrowLeft /></Tool>
        <div className="canvas-title-slot">{name.editing ? <CanvasNameInput name={name} /> : <CanvasTitleButton board={currentBoard} onClick={() => {if(!locked())name.begin(currentBoard)}} />}</div>
        <div className="canvas-save" data-failed={saveFailed}>
          <span role="status">{status === '已保存' && <Check aria-hidden="true" />}{status}</span>
          {saveFailed && !name.conflict && <Tool label="重试保存" action={() => { if (name.error) void name.act(); if (saver.current?.dirty()) void saver.current.flush();if(scene.state?.error)void scene.retry() }}><RotateCw /></Tool>}
        </div>
      </div>
      <div className="canvas-history canvas-float" role="group" aria-label="撤销历史（离开或刷新后清空）">
        <Tool label="撤销" disabled={!scene.state?.canUndo||uiLocked} action={()=>void scene.undo()}><Undo2/></Tool>
        <Tool label="重做" disabled={!scene.state?.canRedo||uiLocked} action={()=>void scene.redo()}><Redo2/></Tool>
      </div></div>
      {scene.readError&&<div className="canvas-message canvas-float" role="alert">{scene.readError}<button onClick={scene.reload}>重试读取画布</button></div>}
      {!!scene.state?.error&&<div className="canvas-message canvas-float canvas-command-error" role="alert">
        {canvasErrorMessage(scene.state.error)}。未确认的操作仍保留。<button onClick={scene.discard}>撤销失败的操作</button>
        <button disabled={!!scene.edit} onClick={scene.reload}>重新加载画布</button>
      </div>}
      {scene.draftWarning&&<div className="canvas-message canvas-float" role="status">{scene.draftWarning}</div>}
      {saveError && <p className="canvas-message canvas-float" role="alert">{saveError}。当前视角仍保留，请重试保存。</p>}
      {notice && <div className="canvas-message canvas-float" role="status"><span>{notice}</span><Tool label="关闭提示消息" action={() => setNotice('')}><X /></Tool></div>}
      {imports.failures.length>0&&<div className="canvas-image-failures canvas-float" role="alert"><strong>图片导入失败</strong><ul>{imports.failures.map((f,i)=><li key={i}>{f.file.name}：{f.error}</li>)}</ul><button disabled={uiLocked} onClick={imports.retry}>重试导入</button><button onClick={imports.clear}>清除失败提示</button></div>}
    </div>
    <input hidden ref={fileInput} aria-label="选择本地图片" data-canvas-image-input type="file" accept="image/png,image/jpeg,image/webp" multiple onChange={e=>{filesAt(Array.from(e.target.files??[]),center());e.target.value=''}}/>
    <div className="canvas-tools canvas-float" role="group" aria-label="画布工具">
      {toolItems.map(item=><Tool key={item.tool} label={item.label} pressed={item.tool==='rectangle'?['rectangle','ellipse','diamond'].includes(tool):tool===item.tool} action={()=>activate(item.tool)} disabled={!!scene.edit||!scene.state}>{item.icon}</Tool>)}
      <button aria-label="操作提示" title="操作提示" aria-expanded={helpOpen} onClick={() => showHelp(!helpOpen)}><CircleHelp /></button>
      {shapeMenu&&<div className="canvas-shape-menu canvas-float">{(['rectangle','ellipse','diamond'] as const).map((shape,i)=><button key={shape} onClick={()=>{setTool(shape);setShapeMenu(false);viewport.surfaceRef.current?.focus()}}>{['矩形','椭圆','菱形'][i]}</button>)}</div>}
    </div>
    <div id="canvas-gesture-help" inert={!helpOpen} className="canvas-help canvas-float">
      <p><strong>移动与缩放</strong><br/>选择对象，拖动空白处平移。H 抓手、V 选择、T 文字、N 便签、S 形状、I 图片。滚轮缩放；触控板双指滚动平移、捏合缩放。Shift + 滚轮横移，Ctrl + 滚轮缩放。图片支持本地静态 PNG、JPEG、WebP，单图 20 MiB、3200 万像素以内。撤销历史仅在本次打开时有效。</p>
      <Tool label="关闭操作提示" action={() => showHelp(false)}><X /></Tool>
    </div>
    {selected&&!scene.edit&&isSelectedVisible&&selectionTop&&<CanvasSelectionBar anchor={selectionTop} size={viewport.size} node={selected} enabled={!uiLocked} menu={menu} setMenu={setMenu} panel={properties} setPanel={setProperties} run={nodeAction}/>}
    {selected&&properties&&!scene.edit&&<CanvasProperties key={selected.id} node={selected} enabled={!uiLocked} onPatch={patch} onAction={nodeAction} onClose={()=>setProperties(false)}/>}
    {scene.edit&&<CanvasEditActions onCommit={()=>void scene.commitEdit()} onCancel={scene.cancelEdit} busy={!!scene.state?.busy}/>}
    <div className="canvas-zoom canvas-float" role="group" aria-label="视角控制">
      <Tool label="缩小" action={() => viewport.zoomBy(1 / 1.25)} disabled={viewport.view.scale <= 0.1}><Minus /></Tool>
      <Tool label="恢复 100% 缩放" action={viewport.resetScale}>{Math.round(viewport.view.scale * 100)}%</Tool>
      <Tool label="放大" action={() => viewport.zoomBy(1.25)} disabled={viewport.view.scale >= 4}><Plus /></Tool>
      <Tool label="回到原点" action={viewport.resetOrigin}><Crosshair /></Tool>
    </div>
  </section>
}
