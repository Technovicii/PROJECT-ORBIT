import test from 'node:test'
import assert from 'node:assert/strict'
import {parseRange,planOutput,moveFile,movePage,estimate,wrap,PDF_LIMITS,batchPreflight} from '../src/laboratory/tools/pdf/model.ts'
const p=(s,n)=>({key:s+':'+n,source:s,number:n,angle:n===1?90:0,offset:0,width:300,height:500})
const q={sources:['A','B'].map(id=>({id,file:{size:1}})),pages:[p('A',1),p('A',2),p('B',1),p('B',2)]}
test('PDF 原始页号与输出索引独立；要求表达式按升序，拒绝越界、重复、逆序与空段',()=>{
 assert.deepEqual(parseRange('1, 3-4，5',5),[1,3,4,5])
 for(const [s,why] of [['','不能为空'],['0','越界'],['1,4-6','越界'],['5-1','逆序'],['3,1','逆序'],['1,1','重复'],['1-3,3','重复'],['1,,2','格式'],['-1','格式']])assert.throws(()=>parseRange(s,5),new RegExp(why))
})
test('重排与切换操作不改原队列，提取保持输出次序，空选择可见反馈',()=>{
 const pages=movePage(q.pages,3,0),selected=new Set(['A:1','B:2'])
 assert.deepEqual(planOutput(pages,'extract',selected,'every','1','')[0].map(p=>p.key),['B:2','A:1'])
 assert.deepEqual(planOutput(pages,'merge',selected,'every','2','')[0],pages)
 assert.deepEqual(q.pages.map(p=>p.key),['A:1','A:2','B:1','B:2'])
 assert.throws(()=>planOutput(pages,'extract',new Set(),'every','1',''),/选择/)
 assert.deepEqual(moveFile({...q,pages},1,0).pages.map(p=>p.key),['B:2','B:1','A:1','A:2'])
 assert.equal(wrap(-90),270);assert.equal(wrap(450),90)
})
test('拆分每页、分组、多个自定义；上限/重复/不合法按页拒绝',()=>{
 const split=(method,arg,expr)=>planOutput(q.pages,'split',new Set(),method,arg,expr).map(g=>g.map(p=>p.key))
 assert.deepEqual(split('every','3',''),[['A:1','A:2','B:1'],['B:2']])
 assert.equal(split('page','0','').length,4)
 assert.deepEqual(split('ranges','0','1,4；2-3'),[['A:1','B:2'],['A:2','B:1']])
 assert.throws(()=>split('ranges','','1-2;2-3'),/重复/);assert.throws(()=>split('every','-1',''),/整数/)
 assert.throws(()=>planOutput(Array(101).fill(p('A',1)),'split',new Set(),'page','',''),/100/)
})
test('工作量预算计入每份文件的重复资源和页数；输入量、单份及合计预检',()=>{
 assert.throws(()=>batchPreflight(q,Array(7).fill({size:1})),/最多/)
 assert.throws(()=>batchPreflight(q,[{size:0}]),/为空/);assert.throws(()=>batchPreflight(q,[{size:25*2**20}]),/单份/)
 assert.throws(()=>batchPreflight(q,Array(3).fill({size:18*2**20})),/总量/)
 const heavy={sources:[{id:'A',file:{size:12*2**20}}],pages:Array.from({length:100},(_,i)=>p('A',i+1))}
 assert.ok(estimate(heavy,[heavy.pages])<PDF_LIMITS.workingBytes)
 assert.ok(estimate(heavy,heavy.pages.map(p=>[p]))>PDF_LIMITS.workingBytes)
})
