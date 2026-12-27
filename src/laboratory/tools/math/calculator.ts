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
const isVariable = (name: string) => /^[a-z]{1,16}$/.test(name) &&
  !['pi','e','nan','infinity','prototype','constructor','this', ...scientificFunctions].includes(name)
export const VARIABLE_LIMIT = 8
type Token = {text:string; start:number; end:number}
type Bindings = ReadonlyMap<string, number>
type Node = (values: Bindings) => number
// Compile only the calculator's whitelisted grammar. No source is ever executed.
// Nodes close over numeric operations and validated identifiers; graph samples can reuse them.
function parse(input: string, mode: AngleMode, allowVariables: boolean) {
  const variables = new Map<string, Token[]>()
  if (input.length > EXPRESSION_LIMIT) return bad('表达式最多 512 个字符，请缩短后重试。')
  if (!input.trim()) return bad('请输入表达式。')
  const scan = /\s+|(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|[a-zA-Z]+|[()+\-*/^%°×÷−π√]/gy
  const alias = new Map([['×','*'],['÷','/'],['−','-'],['π','pi'],['√','sqrt']])
  const tokens: string[] = [], spans: Token[] = []
  for (let pos = 0; pos < input.length;) {
    scan.lastIndex = pos
    const m = scan.exec(input)
    if (!m) return bad('仅支持数字、括号和面板所列的运算符、常数及函数。')
    pos = scan.lastIndex
    if (!m[0].trim()) continue
    const text = alias.get(m[0]) ?? m[0].toLowerCase()
    spans.push({text, start:m.index, end:pos})
    if (tokens.push(text) > MAX_TOKENS) return bad('表达式过于复杂，请拆分计算。')
  }
  let i = 0
  const toRad = (n: number) => mode === 'DEG' ? n * (Math.PI / 180) : n
  const fn: Record<string, (n: number) => number> = {
    sqrt: Math.sqrt, abs: Math.abs, ln: Math.log, log: Math.log10, sin: n => Math.sin(toRad(n)), cos: n => Math.cos(toRad(n)),
    tan: n => Math.abs(Math.cos(toRad(n))) < 1e-15 ? bad('该角度的正切无定义。') : Math.tan(toRad(n)),
  }
  const checkDepth = (d: number) => { if (d > MAX_DEPTH) bad('嵌套或连续运算过深，请拆分计算。') }
  function atom(d: number): Node {
    checkDepth(d)
    const t = tokens[i++]
    if (t === undefined) return bad('表达式不完整，请补全数字或括号。')
    if (/^[\d.]/.test(t)) { const literal=finite(Number(t)); return () => literal }
    if (t === 'pi') return () => Math.PI
    if (t === 'e') return () => Math.E
    const func = Object.hasOwn(fn, t) ? fn[t] : null
    if (!func && allowVariables && isVariable(t)) {
      if (tokens[i] === '(') return bad('未知函数；变量与括号相乘时请写 ×。')
      const positions = variables.get(t) ?? []
      positions.push(spans[i-1]); variables.set(t, positions)
      if (variables.size > VARIABLE_LIMIT) return bad('每个公式最多 8 个变量。')
      return values => {
        const value=values.get(t)
        return typeof value === 'number' && Number.isFinite(value) ? value : bad('变量必须填写有限数字。')
      }
    }
    if (!func && t !== '(') return bad('无法识别该数值或函数；乘法请显式输入 ×。')
    if (func && tokens[i++] !== '(') return bad('函数参数需放在括号内，例如 sin(30)。')
    const val = sum(d + 1)
    if (tokens[i++] !== ')') return bad('缺少配对的右括号。')
    return func ? values => finite(func(val(values))) : val
  }
  function power(d: number): Node {
    let node = atom(d)
    if (tokens[i] === '%') { ++i; const base=node; node=v=>base(v)/100 }
    else if (tokens[i] === '°') { ++i; const base=node; node=v=>mode === 'RAD' ? finite(base(v)*(Math.PI/180)) : base(v) }
    if (tokens[i] !== '^') return node
    ++i; const exponent=unary(d+1); return v=>finite(node(v)**exponent(v))
  }
  function unary(d: number): Node {
    checkDepth(d)
    if (tokens[i] === '+' || tokens[i] === '-') { const sign=tokens[i++]; const value=unary(d+1); return sign==='-'?v=>-value(v):value }
    return power(d)
  }
  function product(d: number): Node {
    let n=unary(d)
    while (tokens[i] === '*' || tokens[i] === '/') {
      const op=tokens[i++], left=n, right=unary(d)
      n=v=>{const a=left(v), b=right(v); if(op==='/' && b===0) return bad('不能除以零。'); return finite(op==='*'?a*b:a/b)}
    }
    return n
  }
  function sum(d: number): Node {
    let n=product(d)
    while(tokens[i]==='+' || tokens[i]==='-'){
      const op=tokens[i++], left=n, right=product(d)
      n=v=>finite(op==='+'?left(v)+right(v):left(v)-right(v))
    }
    return n
  }
  const tree=sum(0)
  if(i!==tokens.length) return bad('有多余的符号或括号；乘法请显式输入 ×。')
  return {variables, run:(values:Bindings)=>finite(tree(values))}
}

const emptyBindings: Bindings = new Map()
export function evaluate(input: string, mode: AngleMode) { return parse(input, mode, false).run(emptyBindings) }
export function formulaNames(input: string): string[] { return [...parse(input,'DEG',true).variables.keys()] }
export function compileFormula(input: string, mode: AngleMode) {
  const {variables,run}=parse(input,mode,true)
  return {names:[...variables.keys()], run}
}
export function applyFormula(input: string, mode: AngleMode, values: ReadonlyMap<string, number>) {
  for (const [name,value] of values) {
    if (!isVariable(name) || !Number.isFinite(value)) return bad('变量名无效、与内置常量或函数冲突，或数值不是有限数字。')
  }
  const {variables,run} = parse(input,mode,true)
  const raw=run(values)
  if (values.size !== variables.size) return bad('多余的变量未用于公式。')
  const patches = [...variables].flatMap(([name,spans]) => spans.map(span => ({...span, value:values.get(name)!}))).sort((a,b) => b.start-a.start)
  let preview = input
  for (const {start,end,value} of patches) preview = preview.slice(0,start)+'('+String(value)+')'+preview.slice(end)
  return {raw,preview}
}

export function displayNumber(n: number): string {
  return String(Number(n.toPrecision(13)))
}
