import test from 'node:test'
import assert from 'node:assert/strict'
import { defaultPdfOptions, planPdf } from '../src/canvas/exportPdfPlan.ts'
import { canvasFilename, chooseCanvasSave, saveCanvasFile } from '../src/canvas/exportSave.ts'
const rect=(left,top,right,bottom)=>({left,top,right,bottom})
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,`${a} != ${b}`)
test('PDF A4/A3 orientation, centered fit, margins and exact aspect ratio',()=>{
  const b=rect(-400,-250,600,250),o=defaultPdfOptions(),p=planPdf(b,o)
  near(p.paperWidthPt,297*72/25.4);near(p.paperHeightPt,210*72/25.4)
  assert.equal(p.pages.length,1);const page=p.pages[0]
  near(page.widthPt/page.heightPt,2);near(page.xPt,(p.paperWidthPt-page.widthPt)/2);near(page.yPt,(p.paperHeightPt-page.heightPt)/2)
  assert.deepEqual(page.bounds,b);assert.ok(page.xPt>=o.marginMm*72/25.4-1e-6)
  const other=planPdf(b,{...o,paper:'A3',orientation:'portrait',dpi:144})
  near(other.paperWidthPt,297*72/25.4);near(other.paperHeightPt,420*72/25.4)
  assert.ok(other.totalPixels>0&&p.workingBytes>=p.totalPixels*16)
})
test('PDF row-major tiles have exact shared edges, last partial tile clipped to original scope',()=>{
  const b=rect(-1000,-500,1600,920),o={...defaultPdfOptions(),mode:'tile',scale:1,dpi:144,paper:'A4'},p=planPdf(b,o)
  assert.ok(p.cols>1&&p.rows>1);assert.equal(p.pages.length,p.cols*p.rows)
  for(const page of p.pages){
    assert.equal(page.number,(page.row-1)*p.cols+page.column)
    assert.ok(page.bounds.left>=b.left&&page.bounds.top>=b.top)
    assert.ok(page.bounds.right<=b.right&&page.bounds.bottom<=b.bottom)
    near(page.widthPt,(page.bounds.right-page.bounds.left)*.75)
    near(page.heightPt,(page.bounds.bottom-page.bounds.top)*.75)
    near(page.xPt,o.marginMm*72/25.4)
    if(page.column<p.cols)near(page.bounds.right,p.pages[page.number].bounds.left)
    if(page.row<p.rows)near(page.bounds.bottom,p.pages[page.number-1+p.cols].bounds.top)
  }
  near(p.pages.at(-1).bounds.right,b.right);near(p.pages.at(-1).bounds.bottom,b.bottom)
})
test('PDF refuses malformed, excessive dimensions and pages; fit warns when too small',()=>{
  const o=defaultPdfOptions()
  assert.throws(()=>planPdf(rect(0,0,0,400),o),/范围/)
  assert.throws(()=>planPdf(rect(0,0,100,100),{...o,marginMm:99}),/参数/)
  assert.throws(()=>planPdf(rect(-1e7,-1e7,1e7,1e7),{...o,mode:'tile'}),/页数/)
  assert.throws(()=>planPdf(rect(0,0,4000,4000),{...o,paper:'A3',dpi:300,marginMm:0}),/像素|内存/)
  assert.match(planPdf(rect(0,0,100000,100000),o).warning,/25%/)
})
test('safe file names keep Unicode, enforce suffix, reject private path/control characters and reserved names',()=>{
  assert.equal(canvasFilename('卡车方案.pdf','pdf'),'卡车方案.pdf')
  assert.equal(canvasFilename('../a/b:c*?','png'),'_a_b_c__.png')
  assert.equal(canvasFilename('CON','cvs'),'_CON.cvs')
  assert.equal(canvasFilename('...','jpg'),'未命名画布.jpg')
  assert.equal([...canvasFilename('中'.repeat(150),'svg').split('.')[0]].length,120)
  assert.throws(()=>canvasFilename('测试','exe'),/未知/)
})
test('editable names append exactly one lowercase .cvs to a safe NFC stem, regardless of the old extension',()=>{
  const cases=[
    ['机械设计方案','机械设计方案.cvs'],['方案.v2.orbitcanvas','方案.v2.cvs'],
    ['稿.v1.CvS.OrBiTcAnVaS.CVS','稿.v1.cvs'],['方案.ORBITCANVAS.cvs. ','方案.cvs'],
    ['请保留.cvs.作为正文.v1','请保留.cvs.作为正文.v1.cvs'],['记录.csv','记录.csv.cvs'],
    ['..','未命名画布.cvs'],['  ','未命名画布.cvs'],['.CVS.orbitcanvas','未命名画布.cvs'],
    ['NUL.OrBitCanvas','_NUL.cvs'],['跨/目录🧭.CVS','跨_目录🧭.cvs'],
    ['e\u0301.v3.CvS','é.v3.cvs'],['🧭'.repeat(121)+'.OrBitCanvas','🧭'.repeat(120)+'.cvs'],
    // Truncation can expose a previously internal known suffix or trailing dot.
    ['中'.repeat(116)+'.cVs.名称','中'.repeat(116)+'.cvs'],
  ]
  for(const [raw,expected] of cases){
    for(const ext of ['cvs','.CVS','orbitcanvas']){
      const out=canvasFilename(raw,ext);assert.equal(out,expected,raw+' / '+ext)
      assert.equal(canvasFilename(out,ext),out,'preview, picker and download must agree')
    }
  }
  for(const ext of ['png','jpg','svg','pdf'])
    assert.equal(canvasFilename('作品.cvs',ext),'作品.cvs.'+ext)
})
test('native destination selected before rendering; cancellation is not a download; rejected writes abort',async()=>{
  const previous=globalThis.window
  const calls=[]
  try{
    globalThis.window={showSaveFilePicker:async opts=>{calls.push(opts.suggestedName);return {name:'用户选择.pdf',createWritable:async()=>({write:async b=>calls.push(b.size),close:async()=>calls.push('closed'),abort:async()=>calls.push('aborted')})}}}
    const dest=await chooseCanvasSave('作品.pdf','pdf');assert.equal(dest.kind,'picker');assert.deepEqual(calls,['作品.pdf'])
    const result=await saveCanvasFile(new Blob(['pdf bytes']),'作品.pdf',undefined,dest)
    assert.deepEqual(result,{kind:'saved',filename:'用户选择.pdf'});assert.deepEqual(calls,['作品.pdf',9,'closed'])
    globalThis.window.showSaveFilePicker=async()=>{throw new DOMException('cancel','AbortError')}
    assert.equal(await chooseCanvasSave('作品.pdf','pdf'),null)
    globalThis.window.showSaveFilePicker=async()=>{throw new DOMException('blocked','SecurityError')}
    assert.equal((await chooseCanvasSave('作品.pdf','pdf')).kind,'download')
    const bad={kind:'picker',filename:'x.pdf',handle:{createWritable:async()=>({write:async()=>{throw Error('disk full')},close:async()=>{throw Error('must not close')},abort:async()=>calls.push('aborted')})}}
    await assert.rejects(saveCanvasFile(new Blob(['abc']),'x.pdf',undefined,bad),/disk full/);assert.equal(calls.at(-1),'aborted')
  }finally{if(previous===undefined)delete globalThis.window;else globalThis.window=previous}
})

test('manual picker name must end in one lowercase .cvs before opening a writer; never writes to legacy user files',async()=>{
  const previous=globalThis.window
  let opened=0
  try{
    for(const name of ['既有工程.orbitcanvas','现有.CVS','混合.oRbItCaNvAs.cvs','末尾.csv','报告.cvs.cvs']){
      globalThis.window={showSaveFilePicker:async()=>({name,createWritable:async()=>{opened++;throw Error('must not open')}})}
      await assert.rejects(chooseCanvasSave('报告.cvs','cvs'),/\.cvs/,name)
    }
    assert.equal(opened,0)
    globalThis.window={showSaveFilePicker:async()=>({name:'允许用户改用此名称.v3.cvs',createWritable:async()=>{opened++}})}
    const target=await chooseCanvasSave('默认.cvs','cvs')
    assert.equal(target.kind,'picker');assert.equal(target.filename,'允许用户改用此名称.v3.cvs');assert.equal(opened,0)
  }finally{if(previous===undefined)delete globalThis.window;else globalThis.window=previous}
})

test('PDF vector path parser handles internal lines, relative arcs/quadratics and closes safely; crossing/invisible raw text is never serialized',async()=>{
  const {pdfPath,vectorPdfPage}=await import('../src/canvas/exportPdfVector.ts')
  assert.equal(pdfPath('M 1 2 L 8 9 h 3 v -2 Z'),'1 2 m\n8 9 l\n11 9 l\n11 7 l\nh')
  const ellipse=pdfPath('M 0 10 a 5 10 0 1 0 10 0 a 5 10 0 1 0 -10 0 Z')
  assert.equal(ellipse.split('\n').filter(x=>x.endsWith(' c')).length,4)
  assert.ok(ellipse.endsWith('h'));assert.throws(()=>pdfPath('M 0 0 R 1 2'))
  const b=rect(0,0,100,100),page=planPdf(b,defaultPdfOptions()).pages[0]
  const safe={kind:'path',bounds:rect(10,10,20,20),d:'M 10 10 L 20 10 L 20 20 Z',fill:'#ff0000'}
  const scene={bounds:b,region:false,commands:[safe]}
  const content=vectorPdfPage(scene,page)
  assert.match(content,/1 0 0 rg/);assert.match(content,/10 10 m/);assert.match(content,/\nf\n/)
  assert.equal(vectorPdfPage({...scene,commands:[{...safe,bounds:rect(-2,10,20,20)}]},page),null)
  const text={kind:'text',value:'HIDDEN_PRIVATE_MARKER',bounds:rect(10,10,20,20),fill:'#000000',x:10,y:20,size:12,weight:400}
  assert.equal(vectorPdfPage({...scene,commands:[text]},page),null)
  assert.ok(!vectorPdfPage({...scene,commands:[safe,{...text,bounds:rect(120,120,130,130)}]},page).includes(text.value))
})

test('shape-only PDF is a real path stream with correct xref offsets, no image object or metadata',async()=>{
  const {renderPdf}=await import('../src/canvas/exportPdf.ts')
  const b=rect(-20,-20,120,120)
  const scene={bounds:b,region:false,commands:[{kind:'path',bounds:rect(0,0,100,100),d:'M 0 0 L 100 0 L 100 100 Z',fill:'#2570ae'}]}
  const blob=await renderPdf(scene,async()=>{throw Error('pure vector should never read images')},defaultPdfOptions())
  assert.equal(blob.type,'application/pdf')
  const bytes=new Uint8Array(await blob.arrayBuffer()),raw=Buffer.from(bytes).toString('latin1')
  assert.match(raw,/^%PDF-1\.4/);assert.match(raw,/\/Type \/Page /);assert.doesNotMatch(raw,/\/Subtype \/Image|\/EmbeddedFiles|\/JavaScript/)
  assert.match(raw,/100 0 l/)
  const match=raw.match(/startxref\n(\d+)\n%%EOF/);assert.ok(match);const xref=Number(match[1]);assert.equal(raw.slice(xref,xref+4),'xref')
  const lines=raw.slice(xref).split('\n'),n=Number(lines[1].split(' ')[1])
  for(let i=1;i<n;i++){const offset=Number(lines[i+2].slice(0,10));const header=i+' 0 obj\n';assert.equal(raw.slice(offset,offset+header.length),header)}
})
