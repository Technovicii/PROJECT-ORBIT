import {evaluate, EXPRESSION_LIMIT, formulaNames, type AngleMode} from './calculator.ts'

export interface Calculation {expression:string; angle:AngleMode; raw:number}
export interface SavedFormula {id:string; name:string; expression:string; angle:AngleMode}
export interface Notebook {version:1; enabled:boolean; limit:number; history:Calculation[]; formulas:SavedFormula[]}
export const notebookKey='orbit.laboratory.calculator.v1'
export const HISTORY_MAX=100, FORMULA_MAX=80, NAME_MAX=60
export const emptyNotebook=():Notebook=>({version:1,enabled:false,limit:24,history:[],formulas:[]})
type Reader=Pick<Storage,'getItem'>
type Store=Pick<Storage,'getItem'|'setItem'>
const problem=(msg:string):never=>{throw new Error(msg)}
const angleOK=(v:unknown):v is AngleMode=>v==='DEG'||v==='RAD'
const object=(v:unknown):v is Record<string,unknown>=>typeof v==='object'&&v!==null&&!Array.isArray(v)
const validExpr=(v:unknown):v is string=>typeof v==='string'&&v.length<=EXPRESSION_LIMIT&&!!v.trim()
export const sameCalculation=(a:Calculation,b:Calculation)=>a.expression===b.expression&&a.angle===b.angle
export const addCalculation=(entries:Calculation[],item:Calculation,limit:number)=>[item,...entries.filter(e=>!sameCalculation(e,item))].slice(0,limit)
const nameKey=(name:string)=>name.normalize('NFKC').trim().toLowerCase()
const validName=(v:unknown):v is string=>typeof v==='string'&&v.length<=NAME_MAX&&!!v.trim()
const validLimit=(v:unknown):v is number=>typeof v==='number'&&Number.isInteger(v)&&v>=1&&v<=HISTORY_MAX
export function readNotebook(storage:Reader):Notebook {
  const text=storage.getItem(notebookKey)
  if(text===null)return emptyNotebook()
  const fail=()=>problem('本机计算器记录无法读取，原数据未被覆盖。可在数据说明中清除。')
  if(text.length>250000)return fail()
  let n:unknown
  try{n=JSON.parse(text)}catch{return fail()}
  if(!object(n)||n.version!==1||typeof n.enabled!=='boolean'||!validLimit(n.limit)||!Array.isArray(n.history)||!Array.isArray(n.formulas)||n.history.length>n.limit||n.formulas.length>FORMULA_MAX)return fail()
  const ids=new Set<string>(), names=new Set<string>()
  const history:Calculation[]=[], formulas:SavedFormula[]=[]
  try {
    for(const h of n.history){
      if(!object(h)||!validExpr(h.expression)||!angleOK(h.angle)||typeof h.raw!=='number'||!Number.isFinite(h.raw))return fail()
      // Historical Math functions may differ in their last bit between JS engines.
      evaluate(h.expression,h.angle)
      history.push({expression:h.expression,angle:h.angle,raw:h.raw})
    }
    for(const f of n.formulas) {
      if(!object(f)||typeof f.id!=='string'||!f.id||f.id.length>80||ids.has(f.id)||!validName(f.name)||names.has(nameKey(f.name))||!validExpr(f.expression)||!angleOK(f.angle))return fail()
      formulaNames(f.expression);ids.add(f.id);names.add(nameKey(f.name))
      formulas.push({id:f.id,name:f.name,expression:f.expression,angle:f.angle})
    }
  } catch{return fail()}
  return {version:1,enabled:n.enabled,limit:n.limit,history,formulas}
}
export function saveFormula(book:Notebook,formula:SavedFormula,edit=false):Notebook {
  if(typeof formula.id!=='string'||!formula.id||formula.id.length>80)return problem('公式标识无效。')
  if(!validName(formula.name))return problem('公式名称不能为空，最多 60 个字符。')
  if(!validExpr(formula.expression)||!angleOK(formula.angle))return problem('公式表达式或角度模式无效。')
  formulaNames(formula.expression)
  if(book.formulas.some(f=>f.id!==formula.id&&nameKey(f.name)===nameKey(formula.name)))return problem('已有同名公式，请换一个名称。')
  const exists=book.formulas.some(f=>f.id===formula.id)
  if(edit&&!exists)return problem('该公式已删除，请重新创建。')
  if(!edit&&(exists||book.formulas.length>=FORMULA_MAX))return problem('无法新增公式；最多保存 80 个。')
  const clean={id:formula.id,name:formula.name.trim(),expression:formula.expression.trim(),angle:formula.angle}
  return {...book,formulas:edit?book.formulas.map(f=>f.id===clean.id?clean:f):[clean,...book.formulas]}
}
export function configureHistory(book:Notebook,limit:number,enabled:boolean,erase=false):Notebook {
  if(!validLimit(limit))return problem('记录上限必须是 1 至 100 之间的整数。')
  return {...book,enabled,limit,history:erase?[]:book.history.slice(0,limit)}
}
export function storeNotebook(storage:Store,apply:(current:Notebook)=>Notebook):Notebook {
  const old=readNotebook(storage),next=apply(old)
  // A no-op (e.g. recording after opt-out in another tab) never creates a storage key.
  if(next!==old)storage.setItem(notebookKey,JSON.stringify(next))
  return next
}
