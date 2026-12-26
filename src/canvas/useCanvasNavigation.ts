import {useMemo,useState} from 'react'
import {buildBoardSearchIndex,buildMinimap,projectSearchReveal,searchBoard,searchBounds,type NavigationScene,type SearchCache,type SearchHit,type RevealProjection,type MinimapModel} from './canvasNavigation'
import type {useCanvasViewport} from './useCanvasViewport'
import type {CanvasView} from './model'
import type {Point} from './viewport'
// Weak content identity cache; no camera/React refs involved in geometry.
const minimapCache=new WeakMap<NavigationScene,MinimapModel>()
function cachedMinimap(scene:NavigationScene){const old=minimapCache.get(scene);if(old)return old;const model=buildMinimap(scene);minimapCache.set(scene,model);return model}
type Camera=ReturnType<typeof useCanvasViewport>
type Options={scene:NavigationScene;viewport:Camera;blocked:()=>boolean;notice:(s:string)=>void;prepare:()=>void;onHit:(hit:SearchHit,temporary:boolean)=>void;focus:()=>void}
export function useCanvasNavigation({scene,viewport,blocked,notice,prepare,onHit,focus}:Options){
  const [searchOpen,setSearchOpen]=useState(false),[miniOpen,setMiniOpen]=useState(false),[query,setQuery]=useState(''),[activeKey,setActiveKey]=useState<string|null>(null),[locatedKey,setLocatedKey]=useState<string|null>(null)
  const [previous,setPrevious]=useState<CanvasView|null>(null)
  const cache=useMemo<SearchCache>(()=>new Map(),[])
  const index=useMemo(()=>buildBoardSearchIndex(scene,cache),[scene,cache])
  const results=useMemo(()=>searchBoard(index,query),[index,query]),ordinal=results.findIndex(r=>r.key===activeKey)
  const active=results[ordinal<0?0:ordinal],located=results.find(r=>r.key===locatedKey)
  const projection=useMemo<RevealProjection|null>(()=>{
    if(!searchOpen||!located?.folded||located.hidden)return null
    try{return projectSearchReveal(scene,index,located)}catch{return null}
  },[scene,index,located,searchOpen])
  const highlight=useMemo(()=>searchOpen&&located&&!located.hidden?searchBounds(projection??scene,located):null,[projection,scene,located,searchOpen])
  const model=useMemo(()=>miniOpen?cachedMinimap(scene):null,[scene,miniOpen])
  function allowed(){if(blocked()){notice('请先完成或取消当前编辑，再进行画布导航。');return false}return true}
  function changeQuery(s:string){setQuery(s);setActiveKey(null);setLocatedKey(null)}
  function closeSearch(restoreFocus=true){setSearchOpen(false);setLocatedKey(null);if(restoreFocus)focus()}
  function toggleSearch(){if(searchOpen){closeSearch();return}if(!allowed())return;prepare();setMiniOpen(false);setSearchOpen(true)}
  function closeMini(restoreFocus=true){setMiniOpen(false);if(restoreFocus)focus()}
  function toggleMini(){if(miniOpen){closeMini();return}if(allowed()){closeSearch(false);setMiniOpen(true)}}
  function locate(hit:SearchHit,fit=false){
    if(!allowed())return
    let reveal:RevealProjection|null=null
    try{reveal=projectSearchReveal(scene,index,hit)}catch{notice('此导图分支的临时展开超出画布范围，原始折叠状态未改变。');return}
    const b=searchBounds(reveal??scene,hit)
    if(!b){notice('该搜索结果已改变或移除，请重新搜索。');return}
    if(locatedKey!==hit.key)setPrevious({...viewport.getView()})
    setActiveKey(hit.key);setLocatedKey(hit.key);onHit(hit,!!reveal)
    if(fit)viewport.fitWorldRect(b,88)
    else viewport.centerOn({x:b.left/2+b.right/2,y:b.top/2+b.bottom/2})
  }
  function step(delta:number){
    if(!results.length)return
    const at=results.findIndex(r=>r.key===active?.key),i=(at+delta+results.length)%results.length
    locate(results[i])
  }
  function remember(){if(!allowed())return false;setPrevious({...viewport.getView()});return true}
  function move(point:Point){viewport.previewCenterOn(point)}
  function finish(){viewport.flush()}
  function back(){
    if(!previous||!allowed())return
    viewport.fitView(previous);setPrevious(null);setLocatedKey(null)
  }
  function restorePanels(search:boolean,mini:boolean){
    setSearchOpen(search);setMiniOpen(mini)
    if(!search)setLocatedKey(null)
  }
  function escape(){
    if(searchOpen){closeSearch();return true}
    if(miniOpen){closeMini();return true}
    return false
  }
  return {searchOpen,miniOpen,query,changeQuery,results,active,position:active?Math.max(0,ordinal)+1:0,located,projection,
    temporary:!!projection,highlight,toggleSearch,closeSearch,toggleMini,closeMini,locate,step,model,previous,remember,move,finish,back,escape,restorePanels}
}
export type CanvasNavigationController=ReturnType<typeof useCanvasNavigation>
