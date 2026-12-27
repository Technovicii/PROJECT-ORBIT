// Compare repository paths, not filesystem lookups: Windows and Linux must produce the same diagnostics.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { posix, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseSync } from 'vite'

const extension = /\.(?:[cm]?[jt]s|[jt]sx)$/i
const declaration = /\.d\.[cm]?ts$/i
const source = path => extension.test(path) && !declaration.test(path)
const fold = path => path.normalize('NFC').toLowerCase()
const unique = xs => [...new Set(xs)].sort()

export function relativeReferences(file, code) {
  const parsed = parseSync(file, code)
  if (parsed.errors.length) throw new Error(file + ': ' + parsed.errors[0].message)
  const refs = []
  const stack = [parsed.program]
  while (stack.length) {
    const node = stack.pop()
    const kind = node.type
    let arg, typeOnly = false, exact = false
    if (['ImportDeclaration','ExportNamedDeclaration','ExportAllDeclaration'].includes(kind)) {
      arg = node.source
      typeOnly = node.importKind === 'type' || node.exportKind === 'type' ||
        !!node.specifiers?.length && node.specifiers.every(s => s.importKind === 'type' || s.exportKind === 'type')
    } else if (kind === 'ImportExpression' || kind === 'TSImportType') {
      arg = node.source
      typeOnly = kind === 'TSImportType'
    } else if (kind === 'NewExpression' && node.callee.name === 'URL') {
      const base = node.arguments[1]
      if (base?.type === 'MemberExpression' && base.property.name === 'url' &&
          base.object.type === 'MetaProperty' && base.object.meta.name === 'import' && base.object.property.name === 'meta') {
        arg = node.arguments[0]
        exact = true
      }
    }
    const spec = arg?.type === 'Literal' ? arg.value :
      arg?.type === 'TemplateLiteral' && !arg.expressions.length ? arg.quasis[0].value.cooked : null
    if (typeof spec === 'string' && /^\.\.?(?:\/|$)/.test(spec)) refs.push({file,spec,typeOnly,exact})
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) { for (const n of child) if (n?.type) stack.push(n) }
      else if (child?.type) stack.push(child)
    }
  }
  return refs
}

/** Files use git's slash separator; references are literal relative ES imports/exports or new URL resources. */
export function checkModulePaths(files, refs) {
  const exact = new Map(), modules = new Map(), types = new Map(), issues = []
  function add(map, key, path) {
    const bucket = map.get(key)
    if (bucket) bucket.push(path)
    else map.set(key, [path])
  }
  for (const path of unique(files)) {
    add(exact, fold(path), path)
    if (source(path)) add(modules, fold(path.replace(extension,'')), path)
    if (declaration.test(path)) add(types, fold(path.replace(declaration,'')), path)
  }
  for (const [kind,map] of [['路径大小写冲突',exact],['同目录可执行模块同名',modules]]) {
    for (const items of map.values()) if (items.length > 1) issues.push(kind + '：' + items.join(' | '))
  }
  let relativeCount = 0
  for (const {file,spec,typeOnly,exact:resource} of refs) {
    const clean = spec.split(/[?#]/,1)[0]
    const directoryOnly = /\/$/.test(clean) || clean === '.' || clean === '..'
    const path = posix.join(posix.dirname(file), clean).replace(/\/$/,'')
    const key = fold(path)
    const hits = new Map()
    // Store the exact spelling that a case-sensitive filesystem would require.
    // Comparing the full filename also catches implicit index/extension casing.
    const take = (paths, expected) => {
      for (const p of paths ?? []) hits.set(p, expected(p))
    }
    if (!directoryOnly) take(exact.get(key), () => path)
    if (!resource && !hits.size && /\.(?:[cm]?js|jsx)$/.test(path)) {
      // Vite permits TS source imports written with their emitted JS extension.
      const tsPath = path.replace(/js(x?)$/, 'ts$1')
      take(exact.get(fold(tsPath)), () => tsPath)
      if (path.endsWith('.js')) take(exact.get(fold(tsPath + 'x')), () => tsPath + 'x')
    }
    if (!resource && !extension.test(path)) {
      const inferred = (dir, p) => dir + posix.extname(p).toLowerCase()
      if (!directoryOnly) {
        take(modules.get(key), p => inferred(path,p))
        take(exact.get(key + '.json'), () => path + '.json')
      }
      const index = posix.join(path,'index')
      take(exact.get(fold(index) + '.json'), () => index + '.json')
      take(modules.get(fold(index)), p => inferred(index,p))
      // Only type-only references may fall back to a declaration; paired .d.ts
      // files are never runtime alternatives to .ts/.tsx or .js/.jsx.
      if (typeOnly && !hits.size) {
        if (!directoryOnly) take(types.get(key), p => path + p.match(declaration)[0].toLowerCase())
        take(types.get(fold(index)), p => index + p.match(declaration)[0].toLowerCase())
      }
    }
    relativeCount++
    const prefix = file + ' → ' + spec + '：'
    if (!hits.size) issues.push(prefix + '未找到仓库内的目标')
    else if (hits.size > 1) issues.push(prefix + '解析不唯一：' + unique(hits.keys()).join(' | '))
    else {
      const [[actual, expected]] = hits
      if (actual !== expected) issues.push(prefix + '大小写与实际路径不符：' + actual)
    }
  }
  return { issues:unique(issues), relativeCount }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const root = execFileSync('git', ['rev-parse','--show-toplevel'], {encoding:'utf8'}).trimEnd()
  const list = flags => execFileSync('git', ['ls-files','-z',...flags], {cwd:root,encoding:'utf8'}).split('\0').filter(Boolean)
  const deleted = new Set(list(['--deleted']))
  const files = unique(list(['--cached','--others','--exclude-standard'])).filter(p => !deleted.has(p))
  const scripts = files.filter(source)
  const refs = scripts.flatMap(f => relativeReferences(f, readFileSync(resolve(root,f),'utf8')))
  const {issues,relativeCount} = checkModulePaths(files, refs)
  console.log('模块路径检查：' + files.length + ' 个版本控制或未忽略文件，' + scripts.length +
    ' 个可执行源码文件，' + relativeCount + ' 个可静态解析的相对引用。')
  if (issues.length) {
    for (const item of issues) console.error(item)
    process.exitCode = 1
  }
}
