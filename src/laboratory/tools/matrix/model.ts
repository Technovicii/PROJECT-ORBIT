import {displayNumber} from '../math/calculator.ts'

// Small, local, dense real matrices only. Grid drafts retain the user's source text.
export const MAX_SIDE = 10, MAX_CELL = 64
export type Grid = string[][]
export type Matrix = number[][]
export type Slot = 'A' | 'B'
export const ops = {
  add:'A + B', sub:'A − B', ab:'A × B', ba:'B × A',
  scaleA:'k × A', scaleB:'k × B', transA:'Aᵀ', transB:'Bᵀ',
  detA:'det(A)', detB:'det(B)', invA:'A⁻¹', invB:'B⁻¹',
} as const
export type Op = keyof typeof ops
const fail = (s:string):never => {throw new Error(s)}
export const cellLabel = (slot:Slot,r:number,c:number) => `${slot} 第 ${r+1} 行第 ${c+1} 列`
function dim(n:number){if(!Number.isInteger(n)||n<1||n>MAX_SIDE)fail('每个矩阵限 1–10 行、1–10 列。')}
function shape(g:unknown[][]) {
  dim(g.length);dim(g[0].length)
  if(g.some(row=>row.length!==g[0].length))fail('矩阵各行必须等宽。')
  return [g.length,g[0].length] as const
}
export const inputId=(s:Slot,r:number,c:number)=>'lab-matrix-'+s+'-'+r+'-'+c
export function numberCell(s:string, name:string) {
  const t=s.trim()
  if(!t)fail(name+' 缺少数值。')
  if(t.length>MAX_CELL)fail(name+' 超过 64 个字符。')
  if(!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(t)||!Number.isFinite(Number(t)))
    fail(name+' 需要有限实数，可使用科学计数法。')
  if(Number(t)===0 && /[1-9]/.test(t.split(/e/i)[0]))fail(name+' 太小，超出数值范围。')
  return Number(t)
}
export function resize(g:Grid,m:number,n:number):Grid {
  dim(m);dim(n)
  return Array.from({length:m},(_,r)=>Array.from({length:n},(_,c)=>g[r]?.[c]??''))
}
export function lostCells(g:Grid,m:number,n:number) {
  dim(m);dim(n)
  return g.reduce((s,row,r)=>s+row.filter((v,c)=>(r>=m||c>=n)&&v!=='').length,0)
}
export function identity(n:number):Grid{dim(n);return Array.from({length:n},(_,r)=>Array.from({length:n},(_,c)=>String(+(r===c))))}
export function pasteGrid(g:Grid,slot:Slot,r:number,c:number,text:string):Grid {
  const [m,n]=shape(g)
  if(!Number.isInteger(r)||r<0||r>=m||!Number.isInteger(c)||c<0||c>=n)fail('粘贴起点不在网格内。')
  if(text.length>(MAX_CELL+2)*MAX_SIDE*MAX_SIDE)fail(cellLabel(slot,r,c)+' 的剪贴板数据过大，未更改原网格。')
  // A single terminal newline is the spreadsheet clipboard record terminator.
  const rows=text.replace(/\r\n?/g,'\n').replace(/\n$/,'').split('\n').map(row=>row.split('\t'))
  if(r+rows.length>MAX_SIDE)fail(cellLabel(slot,MAX_SIDE,c)+' 超出 10 行上限。')
  const w=rows[0].length
  for(const [i,row] of rows.entries()){
    if(c+row.length>MAX_SIDE)fail(cellLabel(slot,r+i,MAX_SIDE)+' 超出 10 列上限。')
    if(row.length!==w)fail(cellLabel(slot,r+i,c+Math.min(w,row.length))+' 的数据与首行列数不符。')
    for(const [j,v] of row.entries())numberCell(v,cellLabel(slot,r+i,c+j))
  }
  const out=resize(g,Math.max(m,r+rows.length),Math.max(n,c+w))
  rows.forEach((row,i)=>row.forEach((v,j)=>{out[r+i][c+j]=v.trim()}))
  return out
}
function parse(g:Grid,slot:Slot){shape(g);return g.map((row,r)=>row.map((v,c)=>numberCell(v,cellLabel(slot,r,c))))}
export function rule(op:Op):string {
  if(op==='ab'||op==='ba')return op==='ab'?'A 的列数必须等于 B 的行数。':'B 的列数必须等于 A 的行数。'
  if(op==='add'||op==='sub')return 'A 和 B 必须行数相同、列数相同。'
  if(op.startsWith('det')||op.startsWith('inv'))return `矩阵 ${op.at(-1)} 须为方阵。`+(op.startsWith('inv')?'求逆还要求非奇异。':'')
  if(op.startsWith('trans'))return '任意实矩阵均可转置，结果的行列数互换。'
  return '标量 k 须为有限实数，结果与原矩阵同尺寸。'
}
function finite(n:number) {if(!Number.isFinite(n))fail('计算超出有限数值范围，请调整数值或单位。');return n===0?0:n}
function div(x:number,y:number){const n=finite(x/y);if(n===0&&x!==0)fail('商过小，超出数值范围。');return n}
function mult(x:number,y:number){const n=finite(x*y);if(n===0&&x!==0&&y!==0)fail('乘积过小，超出数值范围。');return n}
export interface Answer {formula:string; values:Matrix; scalar:boolean; steps:string[]; warning:string}
function determinant(pivots:number[],swaps:number) {
  // Separate binary mantissa/exponent to avoid overflowing intermediate pivot products.
  let mant=swaps%2?-1:1,exp=0
  for(const p of pivots){
    const e=Math.min(1023,Math.floor(Math.log2(Math.abs(p))))
    mant*=p/(2**e);exp+=e
    while(Math.abs(mant)>=2){mant/=2;exp++}
    while(Math.abs(mant)<1){mant*=2;exp--}
  }
  const result=finite(exp===-1075?(mant/2)*Number.MIN_VALUE:mant*2**exp)
  if(!result)fail('行列式过小，超出可表示范围；不能据此判断为奇异。')
  return result
}
function eliminate(a:Matrix,invert:boolean):Omit<Answer,'formula'> {
  const n=a.length, lu=a.map(r=>[...r]),permutation=a.map((_,i)=>i),pivots:number[]=[],steps:string[]=[]
  const scale=Math.max(...a.flat().map(Math.abs))
  let swaps=0,minRatio=1
  const note=(s:string)=>{if(n<=3)steps.push(s)}
  for(let k=0;k<n;k++){
    let p=k
    for(let i=k+1;i<n;i++)if(Math.abs(lu[i][k])>Math.abs(lu[p][k]))p=i
    if(lu[p][k]===0){
      if(invert)fail('矩阵奇异（零主元），没有逆矩阵。')
      note(`第 ${k+1} 列无非零主元，行列式为 0。`)
      return {values:[[0]],scalar:true,steps,warning:''}
    }
    if(p!==k){[lu[k],lu[p]]=[lu[p],lu[k]];[permutation[k],permutation[p]]=[permutation[p],permutation[k]];swaps++;note(`交换第 ${k+1}、${p+1} 行。`)}
    const pivot=lu[k][k];pivots.push(pivot);minRatio=Math.min(minRatio,Math.abs(pivot)/scale)
    note(`第 ${k+1} 列取主元 ${pivot}。`)
    for(let i=k+1;i<n;i++){
      const f=div(lu[i][k],pivot);lu[i][k]=f
      for(let j=k+1;j<n;j++)lu[i][j]=finite(lu[i][j]-mult(f,lu[k][j]))
      if(f)note(`第 ${i+1} 行减去第 ${k+1} 行的 ${f} 倍。`)
    }
  }
  // For small matrices estimate the infinity-norm reciprocal condition from LU solves.
  // Small pivots alone miss e.g. triangular chains with well-separated pivots but large inverse.
  const unsafe=()=>fail('矩阵数值上接近奇异，当前精度无法可靠求逆；未生成逆矩阵。')
  if(invert&&minRatio<=Number.EPSILON*n)unsafe()
  function solve(c:number,rhs:number) {
    const x:number[]=permutation.map(orig=>orig===c?rhs:0)
    for(let i=0;i<n;i++)for(let j=0;j<i;j++)x[i]=finite(x[i]-mult(lu[i][j],x[j]))
    for(let i=n-1;i>=0;i--){
      for(let j=i+1;j<n;j++)x[i]=finite(x[i]-mult(lu[i][j],x[j]))
      x[i]=div(x[i],lu[i][i])
    }
    return x
  }
  const values:Matrix=Array.from({length:n},()=>Array<number>(n).fill(0))
  // For det only, scale RHS by max(abs(A)); a tiny but well-conditioned matrix
  // then does not need an unrepresentably large inverse just to estimate precision.
  let rcond=0
  try {
    for(let c=0;c<n;c++) {
      const x=solve(c,invert?1:scale)
      for(let r=0;r<n;r++)values[r][c]=x[r]
      if(invert)note(`对第 ${c+1} 个单位列前代、回代，得到逆矩阵列 (${x.join(', ')})ᵀ。`)
    }
    const normLog=(mat:Matrix,s:number)=>Math.log(s)+Math.log(Math.max(...mat.map(row=>row.reduce((sum,v)=>sum+Math.abs(v)/s,0))))
    const invScale=Math.max(...values.flat().map(Math.abs))
    const logNormProduct=normLog(a,scale)+normLog(values,invScale)-(invert?0:Math.log(scale))
    rcond=Math.exp(-logNormProduct)
  }catch(e){if(invert)throw e}
  if(invert&&rcond<=Number.EPSILON*n)unsafe()
  const warning=Math.min(minRatio,rcond)<=1e-8?'矩阵接近奇异，结果对微小输入变化敏感，精度可能降低。':''
  if(!invert){
    const d=determinant(pivots,swaps)
    note(`行列式 = (−1)^${swaps} × ${pivots.map(p=>'('+p+')').join(' × ')} = ${d}。`)
    return {values:[[d]],scalar:true,steps,warning}
  }
  return {values,scalar:false,steps,warning}
}
export function compute(op:Op,ga:Grid,gb:Grid,rawK:string):Answer {
  if(!Object.hasOwn(ops,op))fail('未知运算。')
  const binary=['ab','ba','add','sub'].includes(op)
  const left=op==='ba'||op.endsWith('B')?'B':'A',right=left==='A'?'B':'A'
  const first=left==='A'?ga:gb,second=right==='B'?gb:ga
  const [m,n]=shape(first)
  if(binary){
    const [u,v]=shape(second)
    if((op==='ab'||op==='ba')?n!==u:m!==u||n!==v)fail(rule(op)+` 当前 ${left}：${m}×${n}，${right}：${u}×${v}。`)
  }
  if((op.startsWith('det')||op.startsWith('inv'))&&m!==n)fail(rule(op)+` 当前 ${left}：${m}×${n}。`)
  const a=parse(first,left),formula=ops[op],steps:string[]=[]
  if(op.startsWith('det')||op.startsWith('inv'))return {formula,...eliminate(a,op.startsWith('inv'))}
  const b=binary?parse(second,right):[],small=m<=3&&n<=3&&(!binary||b[0].length<=3)
  const note=(r:number,c:number,how:string,v:number)=>{if(small)steps.push(`(${r+1}, ${c+1}) = ${how} = ${v}`);return v}
  let values:Matrix
  if(op==='ab'||op==='ba'){
    values=a.map((row,r)=>b[0].map((_,c)=>{
      const v=row.reduce((s,x,j)=>finite(s+mult(x,b[j][c])),0)
      return note(r,c,small?row.map((x,j)=>`(${x} × ${b[j][c]})`).join(' + '):'',v)
    }))
  }else if(op==='add'||op==='sub')values=a.map((row,r)=>row.map((x,c)=>note(r,c,`${x} ${op==='add'?'+':'−'} (${b[r][c]})`,finite(op==='add'?x+b[r][c]:x-b[r][c]))))
  else if(op==='scaleA'||op==='scaleB'){const k=numberCell(rawK,'标量 k');values=a.map((row,r)=>row.map((x,c)=>note(r,c,`${k} × (${x})`,mult(k,x))))}
  else values=a[0].map((_,r)=>a.map((row,c)=>note(r,c,`${left}(${c+1}, ${r+1})`,row[r])))
  return {values,formula,scalar:false,steps,warning:''}
}
export function formatted(x:number,precision:number|'full') {
  finite(x)
  if(precision==='full')return String(x)
  if(!Number.isInteger(precision)||precision<1||precision>16)fail('请选 1–16 位有效数字或完整精度。')
  const rounded=x.toPrecision(precision)
  // A rounded finite value (e.g. MAX_VALUE at 3 digits) may exceed the float ceiling;
  // display the decimal representation directly rather than printing Infinity.
  if(!Number.isFinite(Number(rounded)))return rounded
  return precision===13?displayNumber(x):String(Number(rounded))
}
export const strings=(m:Matrix,precision:number|'full'='full')=>m.map(r=>r.map(n=>formatted(n,precision)))
export const tsv=(g:Grid)=>g.map(row=>row.join('\t')).join('\n')
