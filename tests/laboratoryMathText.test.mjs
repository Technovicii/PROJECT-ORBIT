import test from 'node:test'
import assert from 'node:assert/strict'
import {evaluate,displayNumber} from '../src/laboratory/tools/math/calculator.ts'
import {convert,numericInput,unitGroups} from '../src/laboratory/tools/math/units.ts'
import {cleanText,FILE_LIMIT,readTextFile,textStats,TEXT_LIMIT} from '../src/laboratory/tools/text/textModel.ts'
import {formatJson} from '../src/laboratory/tools/text/jsonFormat.ts'
import {diffLines,DIFF_MAX_CELLS,textLines} from '../src/laboratory/tools/text/lineDiff.ts'

const near=(actual,want,eps=1e-12)=>assert.ok(Math.abs(actual-want)<=eps*Math.max(1,Math.abs(want)),actual+' ≉ '+want)
test('科学计算：优先级、幂右结合、负号与百分比、圆轴面积和科学记数法',()=>{
  for(const [expr,n] of [['2+3×4',14],['-2^2',-4],['(-2)^2',4],['2^3^2',512],['2^-3',.125],['120 × 25%',30],['(1+2)%',.03],['.5e+2 ÷ 2',25],['π*(12/2)^2',Math.PI*36],['abs(-1) + sqrt(4) + log(100) + ln(e)',6]])near(evaluate(expr,'DEG'),n)
  assert.equal(displayNumber(evaluate('.1+.2','RAD')),'0.3')
})
test('科学计算：DEG/RAD、显式角度、未定义与定义域',()=>{
  near(evaluate('sin(30°)','DEG'),.5);near(evaluate('sin(30)','DEG'),.5);near(evaluate('sin(30°)','RAD'),.5)
  near(evaluate('sin(π/2)','RAD'),1);near(evaluate('tan(45)+cos(60)','DEG'),1.5)
  for(const e of ['tan(90)','1/0','sqrt(-1)','(-2)^.5','ln(0)','1e999','10^1000'])assert.throws(()=>evaluate(e,'DEG'))
})
test('科学计算：拒绝属性、注入、未知常数、不完整表达式及超长嵌套，不执行输入',()=>{
  for(const s of ['','2π','1..1','alert(1)','this.x','constructor(1)','__proto__','2;3','2+(3','3 2','5(','1e-','4**2','1%%','()','(' .repeat(50)+'1'+')'.repeat(50),'-'.repeat(48)+'1','1^'.repeat(42)+'2','('.repeat(520)])assert.throws(()=>evaluate(s,'DEG'),s)
})
test('十种量纲全部同量纲往返，工程锚点和温度偏移独立',()=>{
  assert.equal(unitGroups.length,10)
  for(const g of unitGroups)for(const a of g.units)for(const b of g.units)for(const n of [-10.25,0,32,1e5])near(convert(g.name,b.symbol,a.symbol,convert(g.name,a.symbol,b.symbol,n)),n,1e-10)
  near(convert('温度','°F','°C',32),0);near(convert('温度','°C','°F',100),212);near(convert('压力','MPa','N/mm²',1),1);near(convert('扭矩','N·m','N·mm',1),1000)
  assert.throws(()=>convert('质量','kg','m',1));assert.throws(()=>convert('长度','m','mm',Infinity));assert.throws(()=>convert('长度','km','m',1e308))
  for(const s of ['','1e','0x10','NaN','Infinity','1,000'])assert.throws(()=>numericInput(s))
  assert.equal(numericInput(' -.25E+2 '),-25)
})
test('文字统计：混合汉字、ZWJ emoji、组合字、CRLF、空行、空串和 UTF-8',()=>{
  const s="汉👩‍🔧é\r\nA B\r\n\r\nA"
  const m=textStats(s);assert.deepEqual([m.characters,m.withoutSpace,m.han,m.words,m.lines,m.bytes],[10,6,1,4,4,Buffer.byteLength(s)])
  const empty=textStats('');assert.deepEqual([empty.characters,empty.lines,empty.bytes],[0,0,0]);assert.equal(textStats("we're in\n").words,2)
})
test('整理：预览为纯函数、保留首次顺序、行末和显式换行；只变更英文字母',()=>{
  assert.equal(cleanText('  哈  \r\n x \n ','trim'),'哈\r\nx\n')
  assert.equal(cleanText('b\r\na\r\nb\r\n','unique'),'b\r\na\r\n')
  assert.equal(cleanText('  \n a\n\n','blank'),' a\n');assert.equal(cleanText('\n\n','blank'),'')
  assert.equal(cleanText('b\r\na\r\n','sort'),'a\r\nb\r\n')
  assert.equal(cleanText('ß中aá','upper'),'ß中Aá');assert.equal(cleanText('ZÉ','lower'),'zÉ')
  assert.equal(cleanText('中\r\nA\nB\r','crlf'),'中\r\nA\r\nB\r\n');assert.equal(cleanText('A\r\nB','lf'),'A\nB')
})
test('UTF-8 本地文件读入、损坏字节、字数和文件上限均先拦截',async()=>{
  assert.equal(await readTextFile(new File([new Uint8Array([0xef,0xbb,0xbf]),'汉\r\n'],'fixture.txt')),'汉\r\n')
  await assert.rejects(readTextFile(new File([new Uint8Array([0xff])],'bad.txt')),/UTF-8/)
  await assert.rejects(readTextFile(new File([new Uint8Array(FILE_LIMIT+1)],'large.txt')),/512/)
  await assert.rejects(readTextFile(new File(['x'.repeat(TEXT_LIMIT+1)],'over.txt')),/过长/)
})
test('JSON 无损：长整数、指数尾数、转义、负零、重复键和 __proto__ 均原样保留',()=>{
  const raw=String.raw`{"n":900719925474099312345678,"heavy":1.2300e+999,"n":-0,"\u006e":true,"__proto__":["<script>","\""],"x":{"a":2,"a":3}}`
  for(const indent of [2,4,0]){const a=formatJson(raw,indent);assert.equal(a.duplicates,3);assert.equal(formatJson(a.text,0).text,raw)}
  assert.equal(formatJson(' { "x" : [true, null] } ',2).text,'{\n  "x": [\n    true,\n    null\n  ]\n}')
})
test('JSON 错位和深度精确报错；拒绝尾逗号、非法转义、超量排版与源文本',()=>{
  assert.throws(()=>formatJson('{\r\n  "a": 1,\r\n}',2),/第 3 行，第 1 列/)
  assert.throws(()=>formatJson('{"😀": }',2),/第 1 行，第 7 列/)
  for(const s of ['','0x10','01','{}true','{"a":NaN}','[1,]','{"a":"\\q"}','{"a":"\\u0xxx"}','"A\nB"','['.repeat(66)+'0'+']'.repeat(66)])assert.throws(()=>formatJson(s,2))
  assert.throws(()=>formatJson('x'.repeat(TEXT_LIMIT+1),2),/过长/)
  assert.throws(()=>formatJson('['.repeat(60)+Array(5500).fill('0').join(',')+']'.repeat(60),4),/排版结果/)
})
test('按行对比：新增删除修改、重复行、行号映射、空白及终止换行',()=>{
  for(const [a,b] of [['','x'],['x',''],['a\nchange\nz','a\nnew\nplus\nz'],['A\nA\nB','A\nB\nB'],['a\n','a'],['😀\r中','😀\r\n中']]){
    const {rows,changes}=diffLines(a,b);assert.deepEqual(rows.filter(r=>r.left!==null).map(r=>r.left),textLines(a).map((_,i)=>i));assert.deepEqual(rows.filter(r=>r.right!==null).map(r=>r.right),textLines(b).map((_,i)=>i))
    assert.equal(changes.length,rows.filter(r=>r.kind!=='same').length)
    for(const r of rows.filter(r=>r.kind==='same'))assert.equal(textLines(a)[r.left],textLines(b)[r.right])
  }
  assert.deepEqual(diffLines('a\nb\nc','a\nx\ny\nc').counts,{added:1,removed:0,modified:1})
  assert.equal(diffLines('a b',' ab ',true).changes.length,0);assert.equal(diffLines('a b',' ab ').changes.length,1)
})
test('长文本对比：5000 行、紧凑前后缀、矩阵上限和字数上限',t=>{
  const fixture=Array.from({length:5000},(_,i)=>'合成第 '+i+' 行'),before=process.memoryUsage(),start=performance.now()
  const left=fixture.join('\n');fixture.splice(2200,1200,...Array.from({length:1200},(_,i)=>'修改 '+i));const result=diffLines(left,fixture.join('\n')),after=process.memoryUsage()
  assert.equal(result.rows.length,5000);assert.equal(result.counts.modified,1200);assert.ok(result.matrixBytes<=DIFF_MAX_CELLS*2)
  t.diagnostic('5000 synthetic lines, 1200 replaced: '+(performance.now()-start).toFixed(1)+'ms; LCS buffer '+result.matrixBytes+'B; process RSS delta '+(after.rss-before.rss)+'B (sample, not peak)')
  assert.throws(()=>diffLines('a\n'.repeat(6000),'b'),/6000/);assert.throws(()=>diffLines('a\n'.repeat(1600),'b\n'.repeat(1600)),/250 万/);assert.throws(()=>diffLines('a'.repeat(TEXT_LIMIT+1),''),/过长/)
})
