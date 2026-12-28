import type {Curve,Param} from './model.ts'
import type {AngleMode} from '../math/calculator.ts'
import type {PlaneMode} from './planePresentation.ts'

// Written only by "暂存当前曲线草稿"; ordinary editing never writes browser storage.
// Validate even same-origin snapshots: keep no arbitrary object keys or extra values.
export type PlaneDraft={version:1;mode:PlaneMode;curves:Curve[];params:Record<string,Param>;angle:AngleMode}
export const draftKey=(mode:PlaneMode)=>'orbit.laboratory.plot.tabDraft.v1.'+mode
export function forgetPlaneDrafts(){
  try{sessionStorage.removeItem(draftKey('plane'));sessionStorage.removeItem(draftKey('polar'));return true}catch{return false}
}
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)
const str=(v:unknown,max:number):v is string=>typeof v==='string'&&v.length<=max
const kinds=['explicit','polar','inverse','parametric','implicit'] as const
export function parseDraft(raw:string,mode:PlaneMode):PlaneDraft|null{
  if(raw.length>65536)return null
  try{
    const v:unknown=JSON.parse(raw)
    if(!record(v)||v.version!==1||v.mode!==mode||v.angle!=='RAD'&&v.angle!=='DEG'||
      !Array.isArray(v.curves)||v.curves.length>6||!record(v.params)||Object.keys(v.params).length>48)return null
    const curves:Curve[]=[],seen=new Set<string>()
    for(const c of v.curves as unknown[]){
      if(!record(c)||!str(c.id,64)||!/^[-a-zA-Z0-9_]+$/.test(c.id)||seen.has(c.id)||
        !kinds.some(k=>k===c.kind)||mode==='polar'&&c.kind!=='polar'||!str(c.expr,512)||
        (c.exprY!==undefined&&!str(c.exprY,512))||!str(c.min,80)||!str(c.max,80)||
        !str(c.color,7)||!/^#[\da-f]{6}$/i.test(c.color)||typeof c.dash!=='boolean'||typeof c.visible!=='boolean'||
        c.angle!==undefined&&c.angle!=='RAD'&&c.angle!=='DEG'||c.quality!==undefined&&c.quality!=='low'&&c.quality!=='standard'&&c.quality!=='high')return null
      seen.add(c.id);curves.push({id:c.id,kind:c.kind as Curve['kind'],expr:c.expr,exprY:c.exprY as string|undefined,
        min:c.min,max:c.max,color:c.color,dash:c.dash,visible:c.visible,quality:c.quality as Curve['quality'],angle:c.angle as Curve['angle']})
    }
    const params=Object.create(null) as Record<string,Param>
    for(const [k,p] of Object.entries(v.params)){
      if(!/^[a-z]{1,16}$/.test(k)||['constructor','prototype'].includes(k)||!record(p)||
        !str(p.value,30)||!str(p.min,30)||!str(p.max,30)||!str(p.step,30))return null
      params[k]={value:p.value,min:p.min,max:p.max,step:p.step}
    }
    return {version:1,mode,curves,params,angle:v.angle as AngleMode}
  }catch{return null}
}
export function saveDraft(draft:PlaneDraft){
  const raw=JSON.stringify(draft)
  if(!parseDraft(raw,draft.mode))throw Error('当前曲线草稿超出暂存上限。')
  sessionStorage.setItem(draftKey(draft.mode),raw)
}
export function readDraft(mode:PlaneMode){
  const raw=sessionStorage.getItem(draftKey(mode)),out=raw&&parseDraft(raw,mode)
  if(!out)throw Error(raw?'暂存草稿无法读取，当前输入未改变。':'本标签页没有此模式的暂存草稿。')
  return out
}
