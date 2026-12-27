import assert from 'node:assert/strict'
import test from 'node:test'
import {runRules,newRule,RULE_LIMIT,FIELD_LIMIT,MATCH_LIMIT} from '../src/laboratory/tools/text/replaceModel.ts'
import {TEXT_LIMIT} from '../src/laboratory/tools/text/textModel.ts'
const make=(find,replacement='',opts={})=>({...newRule(1),find,replacement,...opts})
const out=(s,rules)=>{const v=runRules(s,rules);assert.ok(v.result,JSON.stringify(v.errors));return v.result}
test('多规则按顺序级联、禁用与调序、区分大小写与仅首个，恒等命中不计实际替换',()=>{
  const a=make('a','b',{caseSensitive:false}),b=make('b','C',{global:false}),same=make('C','C'),off=make('(','X',{mode:'regex',enabled:false})
  const x=out('Aab',[a,b,same,off]);assert.equal(x.text,'Cbb')
  assert.deepEqual(x.counts,[{hits:2,changed:2},{hits:1,changed:1},{hits:1,changed:0},{hits:0,changed:0}])
  assert.deepEqual([x.hits,x.changed],[4,3]);assert.equal(out('Aab',[b,a]).text,'bbC')
  assert.equal(out('aaa',[make('a','aa')]).text,'aaaaaa');assert.equal(out('a',[make('a','b'),make('b','a')]).delta.lines.length,0)
})
test('普通模式默认逐字匹配，全部正则符号、美元、换行、删除及 Unicode 不改义',()=>{
  for(const token of ['[','{','}',']','(',')','.','+','?','*','|','^','$','\\','😀','-','\r\n']){
    assert.equal(out('前'+token+'后',[make(token,'$1$&$$')]).text,'前$1$&$$后')
  }
  assert.equal(out('a\n\na',[make('\n','')]).text,'aa')
  const d=out('A\r\nB',[make('\r\n','\n')]);assert.equal(d.text,'A\nB')
  assert.deepEqual(d.delta.lines.map(x=>[x.side,x.text]),[['-','A ⏎ CRLF'],['+','A ⏎ LF']])
})
test('正则捕获 $1/$01/双位捕获/命名组/可选组/美元/前后文等同标准替换',()=>{
  const src='Xab;ac;😀Z'
  for(const p of ['(a)(b)?','(?<head>a)(?<tail>b)?','(a)(b)()()()()()()()()','(?=😀)','^|$']){
    for(const t of ["$$-$1-$2-$0-$5-$10-$01-$11-$99-$&-$'-"+'$'+String.fromCharCode(96)+'-$<head>-$<other>-$<tail>','$$$$','😀\r\n','']){
      for(const global of [true,false]){
        const expected=src.replace(new RegExp(p,global?'gu':'u'),t)
        assert.equal(out(src,[make(p,t,{mode:'regex',global})]).text,expected,p+' '+t)
      }
    }
  }
})
test('零宽在码点上推进（含末尾与空串），无匹配和无效规则不伤原文',()=>{
  assert.equal(out('😀a',[make('(?:)','|',{mode:'regex'})]).text,'|😀|a|')
  assert.equal(out('',[make('^$','初',{mode:'regex'})]).text,'初')
  const d=out('原文',[make('X','Y')]);assert.deepEqual([d.text,d.hits,d.changed],['原文',0,0])
  const bad=runRules('原文',[make('原','新'),make('(' ,'',{mode:'regex'}),make(''),make('[','',{mode:'regex',enabled:false})])
  assert.ok(!bad.result);assert.deepEqual(bad.errors.map(e=>e.row),[1,2])
})
test('限制源、字段、行数、中间输出与累计命中；过限无部分结果',()=>{
  const r=make('中','甲')
  assert.match(runRules('中'.repeat(TEXT_LIMIT+1),[r]).errors[0].message,/原文/)
  assert.match(runRules('中',Array(RULE_LIMIT+1).fill(r)).errors[0].message,/24/)
  assert.match(runRules('中',[]).errors[0].message,/规则/)
  assert.match(runRules('中',[{...r,enabled:false}]).errors[0].message,/启用/)
  for(const k of ['find','replacement'])assert.equal(runRules('中',[{...r,[k]:'x'.repeat(FIELD_LIMIT+1)}]).errors[0].row,0)
  assert.equal(runRules('x'.repeat(70),[make('x','x'.repeat(2048)),make('x','')]).errors[0].row,0)
  assert.equal(runRules('x'.repeat(MATCH_LIMIT),[make('x','y'),make('y','z')]).errors[0].row,1)
  assert.equal(out('x'.repeat(MATCH_LIMIT),[make('x','y')]).hits,MATCH_LIMIT)
  assert.equal(runRules('x'.repeat(1000),[make('x',"$'",{mode:'regex'})]).errors[0].row,0)
})
test('大量差异保留完整输出，右侧节选有上限，支持超 6000 行和长行',()=>{
  const s='alpha\n'.repeat(6500)
  const d=out(s,[make('alpha','试验')]);assert.equal(d.text,'试验\n'.repeat(6500));assert.ok(d.delta.abbreviated);assert.equal(d.delta.lines.length,60)
  const large=out('A'.repeat(TEXT_LIMIT),[make('A','B',{global:false})]);assert.equal(large.text.length,TEXT_LIMIT);assert.ok(large.delta.abbreviated);assert.ok(large.delta.lines.every(x=>x.text.length<=320))
})
