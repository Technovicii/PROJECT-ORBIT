// All offsets are DOM selectionStart/End UTF-16 offsets, not code point counts.
export const FIELD_LIMIT = 512
export const usualFunctions = ['sin','cos','tan','log','ln','sqrt','abs','exp'] as const
export const otherFunctions = ['cot','sec','csc','asin','acos','atan','sinh','cosh','tanh','floor','ceil'] as const
export const symbols = ['x','y','z','t','θ','π','e','^','()','分数','×','÷','+','−','='] as const
const functions = new Set<string>([...usualFunctions,...otherFunctions])
const literals = new Set<string>(symbols)
export function insertFormulaToken(value:string,start:number,end:number,token:string){
  if(!functions.has(token)&&!literals.has(token))return null
  const clamp=(offset:number)=>Math.max(0,Math.min(value.length,Math.trunc(offset)||0))
  const a=clamp(Math.min(start,end)), b=clamp(Math.max(start,end))
  const [inserted,offset] = functions.has(token) ? [token+'()',token.length+1] as const :
    token==='分数'?['()/()',1] as const : token==='()'?['()',1] as const : [token,token.length] as const
  if(value.length-b+a+inserted.length>FIELD_LIMIT)return null
  return {value:value.slice(0,a)+inserted+value.slice(b),caret:a+offset}
}
