import { checkText } from './textModel.ts'

/** Parse JSON syntax while copying raw lexemes. Never materialize numbers or object values. */
export function formatJson(source: string, indent: 0 | 2 | 4) {
  checkText(source)
  const chunks: string[] = []
  let pos = 0, size = 0, duplicates = 0
  const fail = (message: string): never => {
    const lines = source.slice(0, pos).split(/\r\n|[\r\n]/)
    throw new Error('第 ' + lines.length + ' 行，第 ' + ([...(lines.at(-1) ?? '')].length + 1) + ' 列：' + message)
  }
  function add(s: string) {
    size += s.length
    if (size > 1_048_576) fail('排版结果超过 1 Mi 个字符，请选择压缩或较小缩进。')
    chunks.push(s)
  }
  const ws = () => { while (pos < source.length && /[ \t\r\n]/.test(source[pos])) ++pos }
  const line = (level: number) => { if (indent) add('\n' + ' '.repeat(level * indent)) }
  function readString() {
    const start = pos++
    while (pos < source.length) {
      const c = source[pos]
      if (c === '"') { ++pos; return source.slice(start, pos) }
      if (c.charCodeAt(0) < 32) fail('字符串含未转义的控制字符。')
      if (c !== '\\') { ++pos; continue }
      ++pos
      if (source[pos] === 'u') {
        ++pos
        for (let i = 0; i < 4; ++i) {
          if (pos >= source.length || !/[a-fA-F0-9]/.test(source[pos])) fail('Unicode 转义须有四个十六进制数字。')
          ++pos
        }
      } else {
        if (pos >= source.length || !'"\\/bfnrt'.includes(source[pos])) fail('无效的字符串转义。')
        ++pos
      }
    }
    return fail('字符串缺少双引号。')
  }
  const scalar = /(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[Ee][+-]?\d+)?)/y
  function value(level: number) {
    ws()
    if (level > 64) fail('嵌套超过 64 层，请拆分处理。')
    const c = source[pos]
    if (c === '"') { add(readString()); return }
    if (c !== '[' && c !== '{') {
      scalar.lastIndex = pos
      const m = scalar.exec(source)
      if (!m) return fail('需要合法的 JSON 值。')
      pos = scalar.lastIndex; add(m[0]); return
    }
    const isObject = c === '{', end = isObject ? '}' : ']', keys = isObject ? new Set<string>() : null
    ++pos; add(c); ws()
    if (source[pos] === end) { ++pos; add(end); return }
    for (;;) {
      line(level + 1)
      if (keys) {
        if (source[pos] !== '"') fail('对象键须使用双引号。')
        const raw = readString(), key = JSON.parse(raw) as string
        if (keys.has(key)) ++duplicates
        keys.add(key)
        add(raw); ws()
        if (source[pos] !== ':') fail('键后缺少冒号。')
        ++pos; add(indent ? ': ' : ':')
      }
      value(level + 1); ws()
      if (source[pos] === end) { ++pos; line(level); add(end); break }
      if (source[pos] !== ',') fail('需要逗号或闭合括号。')
      ++pos; add(','); ws()
    }
  }
  value(0); ws()
  if (pos !== source.length) fail('根值后有多余字符。')
  return { text:chunks.join(''), duplicates }
}
