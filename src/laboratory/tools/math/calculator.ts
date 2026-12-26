export type AngleMode = 'DEG' | 'RAD'
export const EXPRESSION_LIMIT = 512
const MAX_TOKENS = 320, MAX_DEPTH = 36
const bad = (message: string): never => { throw new Error(message) }
function finite(n: number): number {
  if (Number.isNaN(n)) return bad('结果不是实数，请检查根号、对数或幂的取值范围。')
  if (!Number.isFinite(n)) return bad('结果超出有限数值范围。')
  return Object.is(n, -0) ? 0 : n
}

/** Decimal literals (including scientific notation) and an explicit grammar only. */
export function evaluate(input: string, mode: AngleMode): number {
  if (input.length > EXPRESSION_LIMIT) return bad('表达式最多 512 个字符，请缩短后重试。')
  if (!input.trim()) return bad('请输入表达式。')
  const s = input.replaceAll('×', '*').replaceAll('÷', '/').replaceAll('−', '-').replaceAll('π', 'pi').replaceAll('√', 'sqrt')
  const scan = /\s+|(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|[a-zA-Z]+|[()+\-*/^%°]/gy
  const tokens: string[] = []
  for (let pos = 0; pos < s.length;) {
    scan.lastIndex = pos
    const m = scan.exec(s)
    if (!m) return bad('仅支持数字、括号和面板所列的运算符、常数及函数。')
    pos = scan.lastIndex
    if (!m[0].trim()) continue
    if (tokens.push(m[0].toLowerCase()) > MAX_TOKENS) return bad('表达式过于复杂，请拆分计算。')
  }
  let i = 0
  const toRad = (n: number) => mode === 'DEG' ? n * (Math.PI / 180) : n
  const fn: Record<string, (n: number) => number> = {
    sqrt: Math.sqrt, abs: Math.abs, ln: Math.log, log: Math.log10, sin: n => Math.sin(toRad(n)), cos: n => Math.cos(toRad(n)),
    tan: n => Math.abs(Math.cos(toRad(n))) < 1e-15 ? bad('该角度的正切无定义。') : Math.tan(toRad(n)),
  }
  const checkDepth = (d: number) => { if (d > MAX_DEPTH) bad('嵌套或连续运算过深，请拆分计算。') }
  function atom(d: number): number {
    checkDepth(d)
    const t = tokens[i++]
    if (t === undefined) return bad('表达式不完整，请补全数字或括号。')
    if (/^[\d.]/.test(t)) return finite(Number(t))
    if (t === 'pi') return Math.PI
    if (t === 'e') return Math.E
    const func = Object.hasOwn(fn, t) ? fn[t] : null
    if (!func && t !== '(') return bad('无法识别该数值或函数；乘法请显式输入 ×。')
    if (func && tokens[i++] !== '(') return bad('函数参数需放在括号内，例如 sin(30)。')
    const val = sum(d + 1)
    if (tokens[i++] !== ')') return bad('缺少配对的右括号。')
    return func ? finite(func(val)) : val
  }
  function power(d: number): number {
    let n = atom(d)
    if (tokens[i] === '%') { ++i; n /= 100 }
    else if (tokens[i] === '°') { ++i; n = mode === 'RAD' ? n * Math.PI / 180 : n }
    if (tokens[i] === '^') { ++i; n = finite(n ** unary(d + 1)) }
    return n
  }
  function unary(d: number): number {
    checkDepth(d)
    if (tokens[i] === '+' || tokens[i] === '-') { const sign = tokens[i++]; return (sign === '-' ? -1 : 1) * unary(d + 1) }
    return power(d)
  }
  function product(d: number): number {
    let n = unary(d)
    while (tokens[i] === '*' || tokens[i] === '/') {
      const op = tokens[i++], b = unary(d)
      if (op === '/' && b === 0) return bad('不能除以零。')
      n = finite(op === '*' ? n * b : n / b)
    }
    return n
  }
  function sum(d: number): number {
    let n = product(d)
    while (tokens[i] === '+' || tokens[i] === '-') { const op = tokens[i++], b = product(d); n = finite(op === '+' ? n + b : n - b) }
    return n
  }
  const n = sum(0)
  if (i !== tokens.length) return bad('有多余的符号或括号；乘法请显式输入 ×。')
  return finite(n)
}

export function displayNumber(n: number): string {
  return String(Number(n.toPrecision(13)))
}
