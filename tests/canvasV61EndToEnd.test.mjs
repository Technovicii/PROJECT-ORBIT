// One continuous user journey using a production build and synthetic drawing.
// The only injected application operation is constructing the initial old board.
// Edits, export, import and post-import editing all use the normal UI.
import assert from 'node:assert/strict'
import test from 'node:test'
import {ZipReader,Uint8ArrayReader,Uint8ArrayWriter} from '@zip.js/zip.js'
import {button,surface,back,shot,idleFrame,pose} from './canvasBrowserHelpers.mjs'
import {point,clickWorld,dragScreen,node,editor} from './canvasElementHelpers.mjs'
import {get,dbRows,untilRows} from './canvasV4UiHelpers.mjs'
import {pickNode} from './canvasV61StyleUiHelpers.mjs'
import {popup,downloaded,downloadFallback,installPdfReader,outputFile} from './canvasExportQaHelpers.mjs'
import {storyBoard} from './canvasV61StoryFixture.mjs'

const prop=async p=>{if(!await button(p,'收起属性面板').isVisible())await button(p,'对象属性').click()}
async function closeProp(p){if(await button(p,'收起属性面板').isVisible())await button(p,'收起属性面板').click()}
async function tool(p,label){
 const box=p.getByRole('group',{name:'几何子工具',exact:true})
 if(!await box.isVisible())await button(p,'几何绘制').click()
 await button(box,label).click()
}
const row=(p,kind)=>untilRows(p,r=>r.nodes.some(n=>n.geometryKind===kind),kind).then(r=>r.nodes.find(n=>n.geometryKind===kind))
const number=async(p,label,v)=>p.getByRole('spinbutton',{name:label,exact:true}).fill(String(v))
async function center(el){const r=await el.boundingBox();assert.ok(r);return {x:r.x+r.width/2,y:r.y+r.height/2}}

test('完整使用场景：从锁定底图鼠标绘制、标注和导图修订，到全屏检查、实际 PDF、V2 工程导回后独立再编辑',{timeout:230000},async t=>{
 const {page:p,ids}=await storyBoard(t),before=await dbRows(p)
 await downloadFallback(p)
 await tool(p,'线段');await clickWorld(p,-289,-12);await clickWorld(p,33,-12)
 const segment=await row(p,'segment');assert.ok(segment.width>319)
 await tool(p,'正圆');await button(p,'精确输入').click()
 await number(p,'世界 X',-125);await number(p,'世界 Y',-12);await button(p,'应用数值点').click()
 await number(p,'半径',38);await button(p,'应用数值点').click();const circle=await row(p,'circle');assert.ok(Math.abs(circle.width-76)<1e-5)
 await tool(p,'贝塞尔曲线');await clickWorld(p,-234,32);await clickWorld(p,-125,-92);const curve=await row(p,'bezier')
 const handle=await center(p.locator('[data-geo-point="1"]'))
 await dragScreen(p,handle,{x:handle.x-12,y:handle.y-31},8)
 await untilRows(p,r=>JSON.stringify(get(r,curve.id).points)!==JSON.stringify(curve.points),'Bézier handle committed')
 // Native text editor over the locked image; hide both optional paint layers afterwards.
 await button(p,'选择工具').click();await clickWorld(p,-207,182,2);const ed=editor(p);await ed.waitFor()
 await ed.fill('A–A   /   Ø76   ·   轴孔中心复核');await button(p,'提交正文').click()
 await node(p,ids.annot).focus();await prop(p);await button(p,'纯文字').click()
 await untilRows(p,r=>{const n=get(r,ids.annot);return n.showBorder===false&&n.showBackground===false&&n.text.includes('Ø76')},'dimension note')
 await closeProp(p);await node(p,ids.mind1).focus();await button(p,'导图节点属性').click();await button(p,'菱形').click();await button(p,'无填充').click()
 await untilRows(p,r=>get(r,ids.mind1).mindShape==='diamond'&&get(r,ids.mind1).fillEnabled===false,'decision node')
 await closeProp(p);await node(p,ids.mind1).focus();await button(p,'格式刷').click();await pickNode(p,ids.mind2)
 await untilRows(p,r=>get(r,ids.mind2).fillEnabled===false,'format copied to sibling')
 await pickNode(p,ids.group1);await button(p,'选区变换').click();const angle=p.getByRole('spinbutton',{name:'旋转角度',exact:true})
 await angle.fill('2');await angle.press('Enter');await untilRows(p,r=>r.groups.find(g=>g.id===ids.group)?.rotation===2,'group rotated')
 await closeProp(p);await node(p,ids.ink).focus();await prop(p);const smooth=p.getByRole('slider',{name:'笔迹平滑度',exact:true})
 await smooth.focus();await smooth.press('End');await untilRows(p,r=>get(r,ids.ink).brush.smoothing===1&&get(r,ids.ink).basePaths,'legacy ink revised');await closeProp(p)
 await button(p,'板内搜索').click();const search=p.getByRole('searchbox',{name:'搜索当前画布',exact:true})
 await search.fill('远端材料备注');await p.getByRole('search',{name:'板内搜索面板'}).getByRole('button',{name:/远端材料备注/}).click()
 await node(p,ids.far).waitFor();assert.ok((await pose(p)).cx>6000);await button(p,'关闭板内搜索').click()
 await button(p,'小地图').click();await button(p,'返回上次视角').click();await button(p,'收起小地图').click()
 await clickWorld(p,-374,202);await shot(p,'50-14-story-editor')
 await button(p,'沉浸式全屏').click();await button(p,'退出沉浸式全屏').waitFor();await shot(p,'50-15-story-focus')
 await button(p,'退出沉浸式全屏').click();await surface(p).waitFor()
 const finished=await dbRows(p);assert.deepEqual(get(finished,ids.paper),get(before,ids.paper))
 assert.deepEqual(get(finished,ids.ink).paths.map(a=>a.map(q=>q.p)),get(before,ids.ink).paths.map(a=>a.map(q=>q.p)))
 // Bound the output around the drawing, deliberately excluding the distant note.
 let d=await popup(p);await d.getByLabel('导出范围').selectOption('region')
 const localRight=Math.max(...finished.nodes.filter(n=>n.id!==ids.far).map(n=>n.x+n.width))+18
 assert.ok(localRight<590,'region includes the whole reflowed process tree and fits the 1440px viewport')
 await dragScreen(p,await point(p,-369,-235),await point(p,localRight,273));await p.keyboard.press('Enter')
 await d.getByAltText('当前范围的作品预览').waitFor();await d.getByLabel('文件格式').selectOption('pdf')
 const pdf=await downloaded(p,()=>button(d,'导出作品').click());assert.match(pdf.bytes.subarray(0,8).toString(),/^%PDF/);await d.getByText(/已生成下载/).waitFor();await button(d,'关闭').click()
 await installPdfReader(p)
 const rendered=await p.evaluate(async bytes=>{
  const [a,...rest]=await window.readQaPdf(new Uint8Array(bytes));if(rest.length)throw Error('expected one report page')
  const pix=a.ctx.getImageData(0,0,a.canvas.width,a.canvas.height).data;let tinted=0,ink=0
  for(let i=0;i<pix.length;i+=4){if(pix[i+3]<200)continue;if(pix[i+1]>pix[i]+4&&pix[i+2]<245)tinted++;if(Math.max(...pix.slice(i,i+3))<145)ink++}
  return {text:a.text,tinted,ink,encoded:a.canvas.toDataURL('image/png').split(',')[1],size:[a.canvas.width,a.canvas.height]}
 },[...pdf.bytes]);assert.ok(rendered.tinted>700&&rendered.ink>90,JSON.stringify({tinted:rendered.tinted,ink:rendered.ink,size:rendered.size}))
 assert.doesNotMatch(rendered.text,/远端材料备注/);await outputFile('50-16-story-export.png',Buffer.from(rendered.encoded,'base64'));await outputFile('50-story-output.pdf',pdf.bytes)
 d=await popup(p,'保存可编辑副本');const arc=await downloaded(p,()=>button(d,'保存可编辑副本').click());assert.match(arc.filename,/\.orbitcanvas$/)
 await outputFile('50-story-project.orbitcanvas',arc.bytes);const zip=new ZipReader(new Uint8ArrayReader(arc.bytes),{useWebWorkers:false})
 try{const files=await zip.getEntries(),manifest=JSON.parse(Buffer.from(await files.find(e=>e.filename==='manifest.json').getData(new Uint8ArrayWriter())).toString())
  assert.equal(manifest.formatVersion,2);assert.equal(manifest.counts.nodes,finished.nodes.length);assert.equal(manifest.counts.groups,1);assert.equal(manifest.counts.assets,1)}finally{await zip.close()}
 await button(d,'关闭').click();await back(p);await button(p,'导入').click();d=p.getByRole('dialog',{name:'导入画布',exact:true})
 await d.getByLabel('选择 .orbitcanvas 文件').setInputFiles({name:'复核图板.orbitcanvas',mimeType:'application/zip',buffer:arc.bytes})
 await d.getByText(/校验通过/).waitFor();await button(d,'确认导入').click();await button(d,'打开新画布').click();await surface(p).waitFor();await idleFrame(p)
 const after=await dbRows(p),copy=after.boards.find(b=>b.id!==ids.board);assert.ok(copy)
 const rcopy=after.nodes.filter(n=>n.boardId===copy.id);assert.equal(rcopy.length,finished.nodes.length)
 const note=rcopy.find(n=>n.text?.includes('Ø76'));assert.ok(note&&note.id!==ids.annot);await node(p,note.id).focus()
 await clickWorld(p,note.x+note.width/2,note.y+note.height/2,2);await ed.fill('A–A   /   Ø76   ·   复核完成');await button(p,'提交正文').click()
 const final=await untilRows(p,r=>get(r,note.id).text.endsWith('复核完成'),'new independent board remains editable')
 assert.equal(get(final,ids.annot).text,get(finished,ids.annot).text);assert.equal(get(final,note.id).showBorder,false)
 assert.ok(rcopy.some(n=>n.geometryKind==='bezier')&&rcopy.some(n=>n.kind==='stroke'&&n.basePaths)&&rcopy.some(n=>n.mindShape==='diamond'&&n.fillEnabled===false))
 t.diagnostic(JSON.stringify({archivedNodes:rcopy.length,pdfBytes:pdf.bytes.length,portableBytes:arc.bytes.length,renderedPage:rendered.size,outputNonWhiteInkPixels:rendered.ink}))
})
