export type AngleMode = 'DEG' | 'RAD'
export const EXPRESSION_LIMIT = 512
const MAX_TOKENS = 320, MAX_DEPTH = 36
const bad = (message: string): never => { throw new Error(message) }
function finite(n: number): number {
  if (Number.isNaN(n)) return bad('结果不是实数，请检查根号、对数或幂的取值范围。')
  if (!Number.isFinite(n)) return bad('结果超出有限数值范围。')
  return Object.is(n, -0) ? 0 : n
}
const scientificFunctions = ['sqrt','abs','ln','log','sin','cos','tan']
const plotFunctions = [...scientificFunctions, 'cot','sec','csc','asin','acos','atan','sinh','cosh','tanh','exp','floor','ceil']
const axes = ['x','y','z','t','theta']
const isVariable = (name: string, plotting = false) => /^[a-z]{1,16}$/.test(name) &&
  !['pi','e','nan','infinity','prototype','constructor','this', ...(plotting ? plotFunctions : scientificFunctions)].includes(name)
export const VARIABLE_LIMIT = 8
type Token = {text:string; start:number; end:number}
type Bindings = ReadonlyMap<string, number>
type Eval = (values: Bindings) => number
type Node = {depth:number; run:Eval}
export type PlotFormulaMode = 'value'|'x'|'y'|'z'|'r'|'implicit'
const num = (s:string) => /^[\d.]/.test(s)
const positioned = (message:string,pos:number):never => bad(message+'（第 '+(pos+1)+' 个字符）')

// One scanner and one precedence grammar for calculators, formula notebooks and plotting.
// Only plotting opts into extra operators, notation aliases and a larger function whitelist.
function scanFormula(input:string, plotting:boolean):Token[] {
  if(input.length>EXPRESSION_LIMIT) return bad('表达式最多 512 个字符，请缩短后重试。')
  if(!input.trim()) return bad('请输入表达式。')
  const scan=/\s+|(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|[a-zA-Z]+|[=()+\-*/^%°×÷−π√θ²³]/gy
  const alias:Record<string,string>={'×':'*','÷':'/','−':'-','π':'pi','√':'sqrt','θ':'theta'}
  const tokens:Token[]=[]
  const put=(text:string,start:number,end:number)=>{tokens.push({text,start,end});if(tokens.length>MAX_TOKENS)positioned('表达式过于复杂，请拆分计算。',start)}
  for(let pos=0;pos<input.length;){
    scan.lastIndex=pos
    const m=scan.exec(input)
    if(!m) return positioned('仅支持数字、括号和面板所列的运算符、常数及函数。',pos)
    pos=scan.lastIndex
    if(!m[0].trim())continue
    if(!plotting&&['θ','²','³','='].includes(m[0]))return positioned('不支持该符号。',m.index)
    if(plotting&&(m[0]==='²'||m[0]==='³')){
      if(m.index&&['²','³'].includes(input[m.index-1]))return positioned('连续上标请改用 ^ 和完整指数，例如 x^23。',m.index)
      put('^',m.index,pos);put(m[0]==='²'?'2':'3',m.index,pos);continue
    }
    const text=Object.hasOwn(alias,m[0])?alias[m[0]]:m[0].toLowerCase()
    // "costheta" / "sinx" have an unambiguous suffix; do not split arbitrary parameter names.
    const shorthand=plotting&&plotFunctions.find(fn=>text.startsWith(fn)&&axes.includes(text.slice(fn.length)))
    if(shorthand){put(shorthand,m.index,m.index+shorthand.length);put(text.slice(shorthand.length),m.index+shorthand.length,pos)}
    else put(text,m.index,pos)
  }
  return tokens
}

function plotNotation(tokens:Token[]):Token[]{
  const withCalls:Token[]=[]
  const synthetic=(text:string,t:Token):Token=>({text,start:t.start,end:t.start})
  for(let i=0;i<tokens.length;i++){
    const tok=tokens[i],arg=tokens[i+1];withCalls.push(tok)
    if(!plotFunctions.includes(tok.text)||!arg||arg.text==='(')continue
    // Short form accepts ONE coordinate (or unsigned numeric coefficient × coordinate).
    // Powers and longer arguments must use parentheses, avoiding ambiguous cosθ^2.
    if(!axes.includes(arg.text)&&!num(arg.text))return positioned('函数参数请使用括号，例如 cos(5θ)。',arg.start)
    const group=[arg];i++
    if(num(arg.text)&&tokens[i+1]&&axes.includes(tokens[i+1].text))group.push(tokens[++i])
    if(['^','%','°'].includes(tokens[i+1]?.text))return positioned('简写的幂或后缀有歧义，请给函数参数加括号。',tokens[i+1].start)
    withCalls.push(synthetic('(',arg),...group,synthetic(')',group.at(-1)!))
  }
  const out:Token[]=[]
  for(const tok of withCalls){
    const prev=out.at(-1)?.text
    if(prev){
      const ends=num(prev)||prev===')'||prev==='%'||prev==='°'||(/^[a-z]/.test(prev)&&!plotFunctions.includes(prev))
      const starts=tok.text==='('||/^[a-z]/.test(tok.text)||num(tok.text)
      // Undefined name followed by '(' remains an unknown function (not silent multiplication).
      if(ends&&starts&&!(num(prev)&&num(tok.text))&&
        !(tok.text==='('&&isVariable(prev,true)&&!axes.includes(prev)))out.push(synthetic('*',tok))
    }
    out.push(tok)
  }
  return out
}
function preparePlot(tokens:Token[],mode:PlotFormulaMode):Token[]{
  const eq=tokens.findIndex(t=>t.text==='=')
  if(eq<0)return plotNotation(tokens)
  let depth=0
  for(const tok of tokens.slice(0,eq)){
    depth+=tok.text==='('?1:tok.text===')'?-1:0
    if(depth<0)return positioned('缺少配对的左括号。',tok.start)
  }
  if(depth!==0)return positioned('等号须在括号外，连接两侧完整的表达式。',tokens[eq].start)
  const second=tokens.findIndex((t,i)=>i>eq&&t.text==='=')
  if(second>=0)return positioned('一个表达式最多有一个等号。',tokens[second].start)
  const left=tokens.slice(0,eq),right=tokens.slice(eq+1),sep=tokens[eq]
  if(!left.length||!right.length)return positioned('请补全等号两侧的表达式。',sep.start)
  if(mode==='implicit') {
    const sym=(text:string,at:Token):Token=>({text,start:at.start,end:at.end})
    return [sym('(',left[0]),...plotNotation(left),sym(')',sep),sym('-',sep),sym('(',right[0]),...plotNotation(right),sym(')',right.at(-1)!)]
  }
  if(mode==='value'||left.length!==1||left[0].text!==mode)
    return positioned(mode==='value'?'此处不接受等号。':'该模式仅接受 '+mode+'=… 或直接输入右侧表达式。',sep.start)
  return plotNotation(right)
}

function parse(input:string, mode:AngleMode, allowVariables:boolean, plotMode?:PlotFormulaMode){
  const plotting=plotMode!==undefined,variables=new Map<string,Token[]>()
  const scanned=scanFormula(input,plotting),spans=plotting?preparePlot(scanned,plotMode):scanned
  if(spans.length>MAX_TOKENS)return positioned('展开后超过 320 个记号，请拆分计算。',spans[MAX_TOKENS].start)
  const tokens=spans.map(t=>t.text)
  let i=0,nodes=0
  const issue=(msg:string,index=i):never=>positioned(msg,spans[index]?.start??input.length)
  const depth=(d:number)=>{if(d>MAX_DEPTH)issue('嵌套或连续运算过深，请拆分计算。')}
  const node=(d:number,run:Eval):Node=>{
    if(++nodes>MAX_TOKENS)issue('表达式节点过多。')
    if(plotting)depth(d)
    return {depth:d,run}
  }
  const toRad=(n:number)=>mode==='DEG'?n*(Math.PI/180):n,fromRad=(n:number)=>mode==='DEG'?n*(180/Math.PI):n
  const recip=(v:number)=>Math.abs(v)<1e-15?bad('该角度上函数无定义。'):1/v
  const fn:Record<string,(n:number)=>number>={
    sqrt:Math.sqrt, abs:Math.abs, ln:Math.log, log:Math.log10,
    sin:n=>Math.sin(toRad(n)), cos:n=>Math.cos(toRad(n)),
    tan:n=>Math.abs(Math.cos(toRad(n)))<1e-15?bad('该角度的正切无定义。'):Math.tan(toRad(n)),
    ...(plotting?{cot:(n:number)=>Math.cos(toRad(n))*recip(Math.sin(toRad(n))),sec:(n:number)=>recip(Math.cos(toRad(n))),csc:(n:number)=>recip(Math.sin(toRad(n))),
      asin:(n:number)=>fromRad(Math.asin(n)),acos:(n:number)=>fromRad(Math.acos(n)),atan:(n:number)=>fromRad(Math.atan(n)),
      sinh:Math.sinh,cosh:Math.cosh,tanh:Math.tanh,exp:Math.exp,floor:Math.floor,ceil:Math.ceil}:{}),
  }
  function atom(d:number):Node{
    depth(d)
    const at=i,t=tokens[i++]
    if(t===undefined)return issue('表达式不完整，请补全数字或括号。',at)
    if(num(t)){const n=Number(t);if(!Number.isFinite(n))return issue('数值超出有限范围。',at);return node(1,()=>n)}
    if(t==='pi'||t==='e')return node(1,()=>t==='pi'?Math.PI:Math.E)
    const func=Object.hasOwn(fn,t)?fn[t]:null
    if(!func&&allowVariables&&isVariable(t,plotting)){
      if(tokens[i]==='(')return issue('未知函数；变量与括号相乘时请写 ×。',at)
      const positions=variables.get(t)??[];positions.push(spans[at]);variables.set(t,positions)
      if(variables.size>VARIABLE_LIMIT)return issue('每个公式最多 8 个变量。',at)
      return node(1,values=>{const v=values.get(t);return typeof v==='number'&&Number.isFinite(v)?v:bad('变量必须填写有限数字。')})
    }
    if(!func&&t!=='(')return issue('无法识别该数值或函数；请检查符号。',at)
    if(func&&tokens[i++]!=='(')return issue('函数参数需放在括号内，例如 sin(30)。',i-1)
    const v=sum(d+1)
    if(tokens[i++]!==')')return issue('缺少配对的右括号。',i-1)
    return func?node(v.depth+1,values=>finite(func(v.run(values)))):v
  }
  function power(d:number):Node{
    let a=atom(d)
    if(tokens[i]==='%'||tokens[i]==='°'){const op=tokens[i++],base=a;a=node(base.depth+1,v=>op==='%'?base.run(v)/100:mode==='RAD'?finite(base.run(v)*(Math.PI/180)):base.run(v))}
    if(tokens[i]!=='^')return a
    ++i;const b=unary(d+1);return node(Math.max(a.depth,b.depth)+1,v=>finite(a.run(v)**b.run(v)))
  }
  function unary(d:number):Node{
    depth(d)
    if(tokens[i]==='+'||tokens[i]==='-'){const op=tokens[i++],a=unary(d+1);return node(a.depth+1,v=>op==='-'?-a.run(v):a.run(v))}
    return power(d)
  }
  function product(d:number):Node{
    let a=unary(d)
    while(tokens[i]==='*'||tokens[i]==='/'){
      const op=tokens[i++],left=a,right=unary(d)
      a=node(Math.max(left.depth,right.depth)+1,v=>{const l=left.run(v),r=right.run(v);if(op==='/'&&r===0)return bad('不能除以零。');return finite(op==='*'?l*r:l/r)})
    }return a
  }
  function sum(d:number):Node{
    let a=product(d)
    while(tokens[i]==='+'||tokens[i]==='-'){
      const op=tokens[i++],left=a,right=product(d)
      a=node(Math.max(left.depth,right.depth)+1,v=>finite(op==='+'?left.run(v)+right.run(v):left.run(v)-right.run(v)))
    }return a
  }
  const tree=sum(0)
  if(i!==tokens.length)return issue('有多余的符号或括号；乘法可显式输入 ×。')
  return {variables,normalized:tokens.join(''),run:(values:Bindings)=>finite(tree.run(values))}
}
const emptyBindings:Bindings=new Map()
export function evaluate(input:string,mode:AngleMode){return parse(input,mode,false).run(emptyBindings)}
export function formulaNames(input:string):string[]{return [...parse(input,'DEG',true).variables.keys()]}
export function compileFormula(input:string,mode:AngleMode){
  const {variables,run}=parse(input,mode,true)
  return {names:[...variables.keys()],run}
}
export function compilePlotFormula(raw:string,angle:AngleMode,mode:PlotFormulaMode='value'){
  const {variables,normalized,run}=parse(raw,angle,true,mode)
  return {names:[...variables.keys()],normalized,run}
}
export function applyFormula(input:string,mode:AngleMode,values:ReadonlyMap<string,number>){
  for(const [name,value] of values)if(!isVariable(name)||!Number.isFinite(value))return bad('变量名无效、与内置常量或函数冲突，或数值不是有限数字。')
  const {variables,run}=parse(input,mode,true),raw=run(values)
  if(values.size!==variables.size)return bad('多余的变量未用于公式。')
  const patches=[...variables].flatMap(([name,spans])=>spans.map(span=>({...span,value:values.get(name)!}))).sort((a,b)=>b.start-a.start)
  let preview=input
  for(const {start,end,value} of patches)preview=preview.slice(0,start)+'('+String(value)+')'+preview.slice(end)
  return {raw,preview}
}
export function displayNumber(n:number):string{return String(Number(n.toPrecision(13)))}
