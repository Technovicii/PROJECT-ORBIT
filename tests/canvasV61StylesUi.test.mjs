// Acceptance against Chromium's rendered UI, with synthetic data and simulated IME.
// Physical IME, digitizer and operating system pickers are not exercised.
import assert from 'node:assert/strict'
import test from 'node:test'
import {button,surface,idleFrame,shot} from './canvasBrowserHelpers.mjs'
import {node,editor,clickWorld} from './canvasElementHelpers.mjs'
import {dbRows,get,untilRows} from './canvasV4UiHelpers.mjs'
import {history,sampleScreen} from './canvasInkUiHelpers.mjs'
import {edgePath} from './canvasGraphHelpers.mjs'
import {stylePage,pickNode,textProp,readNode,reload,identity} from './canvasV61StyleUiHelpers.mjs'
const check=(p,name)=>p.getByRole('checkbox',{name,exact:true})
const means=(n,v)=>n===undefined?v:n
const rgbNear=(p,expected)=>assert.ok(p.every((v,i)=>Math.abs(v-expected[i])<=8),JSON.stringify({p,expected}))

test('文本边框和背景四种组合；纯文字透底可双击、模拟中文组词不触发画布命令，重开不变',{timeout:110000},async t=>{
 const {page:p,ids}=await stylePage(t);await textProp(p,ids.text)
 const border=check(p,'显示边框'),bg=check(p,'显示背景')
 const orig=[await border.isChecked(),await bg.isChecked()]
 const dims=n=>[n.x,n.y,n.width,n.height],before=dims(await readNode(p,ids.text))
 for(const [b,f] of [[true,true],[false,true],[true,false],[false,false]]){
   await border.setChecked(b);await bg.setChecked(f)
   const r=await untilRows(p,r=>{const n=get(r,ids.text);return means(n.showBorder,orig[0])===b&&means(n.showBackground,orig[1])===f},'four independent modes')
   assert.deepEqual(dims(get(r,ids.text)),before)
   const [inside]=await sampleScreen(p,[[-72,-30]]);rgbNear(inside,f?[242,217,173]:[188,229,222])
   assert.equal(await node(p,ids.text).locator('rect[stroke]').count(),b?1:0,'only the real optional border is artwork')
 }
 await bg.check();await border.check()
 const width=p.getByRole('spinbutton',{name:'边框粗细',exact:true});await width.fill('5');await width.press('Enter')
 await button(p,'纯文字').click()
 await untilRows(p,r=>{const n=get(r,ids.text);return n.showBorder===false&&n.showBackground===false&&n.borderWidth===5},'remember style while pure')
 await history(p,'撤销');await untilRows(p,r=>{const n=get(r,ids.text);return n.showBorder&&n.showBackground&&n.borderWidth===5},'one undo restores both styles')
 await history(p,'重做');await untilRows(p,r=>!get(r,ids.text).showBorder&&!get(r,ids.text).showBackground,'one redo')
 if(await button(p,'收起属性面板').isVisible())await button(p,'收起属性面板').click()
 await clickWorld(p,-360,195);assert.equal(await p.locator('[data-plain-text=true]').isVisible(),false,'no selected/edit helper after deselection')
 const rgb=await sampleScreen(p,[[-46,-37]]);rgbNear(rgb[0],[188,229,222])
 await clickWorld(p,-180,-60,2);const edit=editor(p);await edit.waitFor()
 await edit.fill('主轴直径五十二，安装间隙三毫米')
 await edit.dispatchEvent('compositionstart',{data:'间'});await edit.press('Enter');await edit.press('b')
 assert.equal(await edit.isVisible(),true,'composition did not commit or activate brush')
 await edit.dispatchEvent('compositionend',{data:'隙'});await edit.fill('主轴直径五十二，安装间隙三毫米')
 await button(p,'提交正文').click();await untilRows(p,r=>get(r,ids.text).text==='主轴直径五十二，安装间隙三毫米','text commit')
 await textProp(p,ids.text);await shot(p,'50-03-pure-text')
 await reload(p);const n=await readNode(p,ids.text)
 assert.equal(n.showBorder,false);assert.equal(n.showBackground,false);assert.equal(n.borderWidth,5);assert.equal(n.text,'主轴直径五十二，安装间隙三毫米')
})

// Oracle uses Chromium glyph layout plus native Path2D, independently of the
// application's hit-testing and safe-area functions.
async function glyphsInside(el){
 return el.evaluate(n=>{
  const art=n.querySelector('path[data-mind-outline]'),target=n.querySelector('.canvas-object-text')?.firstChild
  if(!target||!art)return {bad:'no text/outline'}
  const m=art.getScreenCTM()?.inverse(),ctx=document.createElement('canvas').getContext('2d'),path=new Path2D(art.getAttribute('d'))
  const lines=new Set()
  for(let i=0;i<target.length;i++){
   const range=document.createRange();range.setStart(target,i);range.setEnd(target,i+1)
   const r=range.getBoundingClientRect();if(r.width===0)continue
   lines.add(Math.round(r.y*100)/100)
   for(const [u,v] of [[.1,.25],[.9,.25],[.1,.75],[.9,.75]]){
    const q=new DOMPoint(r.x+r.width*u,r.y+r.height*v).matrixTransform(m)
    if(!ctx.isPointInPath(path,q.x,q.y))return {bad:target.textContent.slice(i,i+1),at:[q.x,q.y]}
   }
  }
  return {lines:lines.size}
 })
}

test('导图 15 个轮廓可切换；长中文、父子、折叠、外连线及分支样式不丢失',{timeout:151000},async t=>{
 const {page:p,ids}=await stylePage(t,'mind')
 const before=await dbRows(p),structure=before.nodes.map(identity),edge=before.edges.find(e=>e.id===ids.edge)
 await pickNode(p,ids.child);await button(p,'导图节点属性').click()
 const names=['矩形','圆角矩形','圆形','椭圆','三角形','菱形','平行四边形','梯形','五边形','六边形','胶囊形','云朵','星形','对话气泡','圆柱体'],variants=new Set(),paths=new Set()
 for(const name of names){
  const item=button(p,name);await item.click()
  await idleFrame(p)
  const r=await dbRows(p),n=get(r,ids.child)
  assert.ok(n.mindShape,name);variants.add(n.mindShape)
  if(name==='圆形')assert.ok(Math.abs(n.width-n.height)<.001,'not an ellipse')
  assert.deepEqual(r.nodes.map(identity),structure);assert.deepEqual(r.edges.find(e=>e.id===ids.edge),edge)
  assert.ok(n.width>=24&&n.height>=24&&n.text.length>20)
  const glyphs=await glyphsInside(node(p,ids.child));assert.ok(glyphs.lines>=2,name+' '+JSON.stringify(glyphs))
  await edgePath(p,ids.edge).waitFor();const d=await edgePath(p,ids.edge).getAttribute('d')
  assert.ok(d&&!/NaN|Infinity/.test(d),name);paths.add(d)
 }
 assert.equal(variants.size,15);assert.ok(paths.size>1,'connection endpoint recomputed along differing outlines')
 await button(p,'菱形').click()
 await p.getByLabel('自定义导图填充颜色',{exact:true}).click()
 const opacity=p.getByRole('textbox',{name:'导图填充颜色 不透明度',exact:true});await opacity.fill('0');await opacity.press('Enter')
 await untilRows(p,r=>get(r,ids.child).fillEnabled!==false&&get(r,ids.child).fillOpacity===0,'zero alpha still enabled')
 await button(p,'无填充').click()
 await untilRows(p,r=>get(r,ids.child).fillEnabled===false,'real no fill')
 await shot(p,'50-04-mind-shapes')
 await reload(p);await pickNode(p,ids.child)
 await button(p,'折叠分支').click();await untilRows(p,r=>get(r,ids.child).collapsed,'fold')
 await node(p,ids.grand).waitFor({state:'hidden'});assert.equal((await dbRows(p)).edges.length,1)
 await button(p,'展开分支').click();await node(p,ids.grand).waitFor()
 assert.equal((await readNode(p,ids.child)).fillEnabled,false)
 await button(p,'导图节点属性').click();await button(p,'恢复分支默认').click()
 await untilRows(p,r=>get(r,ids.child).fillEnabled!==false,'branch default');await history(p,'撤销');await untilRows(p,r=>get(r,ids.child).fillEnabled===false,'restore previous')
 await surface(p).focus()
})

test('格式刷普通/连续/锁定保护：只转移样式，不改变目标文字、位置、尺寸及层级，撤销单步',{timeout:110000},async t=>{
 const {page:p,ids}=await stylePage(t,'brush'),start=await dbRows(p),source=get(start,ids.source)
 const fixed=n=>[n.id,n.kind,n.text,n.x,n.y,n.width,n.height,n.z,n.locked,n.groupId]
 const copied=n=>n.bold===source.bold&&n.fontSize===source.fontSize&&n.color===source.color
 const paint=button(p,'格式刷')
 await pickNode(p,ids.source);await paint.click();await pickNode(p,ids.target)
 await untilRows(p,r=>copied(get(r,ids.target)),'apply once')
 await pickNode(p,ids.other)
 assert.equal((await readNode(p,ids.other)).color,get(start,ids.other).color,'not continuous')
 await history(p,'撤销');await untilRows(p,r=>get(r,ids.target).color===get(start,ids.target).color,'undo apply once')
 await history(p,'重做');await untilRows(p,r=>copied(get(r,ids.target)),'redo')
 await pickNode(p,ids.source);await paint.dblclick()
 await pickNode(p,ids.locked);assert.deepEqual(await readNode(p,ids.locked),get(start,ids.locked),'locked')
 await pickNode(p,ids.other);await untilRows(p,r=>copied(get(r,ids.other)),'continuous target')
 await surface(p).focus();await p.keyboard.press('Escape')
 await reload(p);const current=await dbRows(p)
 for(const id of [ids.source,ids.target,ids.other,ids.locked])assert.deepEqual(fixed(get(current,id)),fixed(get(start,id)))
 assert.ok(copied(get(current,ids.target))&&copied(get(current,ids.other)))
})

test('共用取色器严格校验、低对比提醒、收藏不写作品；取消系统/画布吸管不提交，在作品区取实际色块',{timeout:125000},async t=>{
 const {page:p,ids}=await stylePage(t);await textProp(p,ids.text)
 const title='文字颜色',openPalette=async()=>{const f=p.getByRole('textbox',{name:title+' HEX',exact:true});if(!await f.isVisible())await p.getByLabel('自定义'+title,{exact:true}).click();return f}
 const hex=await openPalette(),rgb=c=>p.getByRole('textbox',{name:title+' '+c,exact:true}),apply=button(p,'应用'+title),eye=button(p,title+' 吸管')
 const rev=async()=>(await dbRows(p)).boards[0].contentRevision,original=await rev()
 await hex.fill('#z00000');await apply.click();assert.match((await p.getByRole('alert').allTextContents()).join(''),/无效|有效/);assert.equal(await rev(),original)
 await rgb('R').fill('256');await rgb('G').fill('52');await rgb('B').fill('83');await apply.click()
 assert.equal(await rev(),original)
 await rgb('R').fill('32');await apply.click();await untilRows(p,r=>get(r,ids.text).color.toLowerCase()==='#203453','valid RGB normalization')
 const rgbRev=await rev();await button(p,title+' 收藏色').click();await button(p,'收藏色 #203453').waitFor()
 assert.equal(await rev(),rgbRev,'favorites do not change content')
 await hex.fill('#ffffff');await hex.press('Enter');await untilRows(p,r=>get(r,ids.text).color==='#ffffff','honor low contrast')
 await p.getByText(/文字与当前底色对比偏低/).waitFor()
 await history(p,'撤销');await untilRows(p,r=>get(r,ids.text).color==='#203453','undo to user color')
 await reload(p);await textProp(p,ids.text);await openPalette()
 await button(p,'收藏色 #203453').waitFor()
 // Native permission UI is not automatable here; isolate the API's cancel result,
 // then exercise the real offline fallback using a visible synthetic swatch.
 await p.evaluate(()=>Object.defineProperty(window,'EyeDropper',{configurable:true,value:class{async open(){window.qaEyeCalled=true;throw new DOMException('cancelled','AbortError')}}}))
 const startRev=await rev();await eye.click();await p.waitForFunction(()=>window.qaEyeCalled===true);await idleFrame(p)
 assert.equal(await rev(),startRev);assert.equal(await p.getByRole('group',{name:'画布吸管取色',exact:true}).isVisible(),false)
 await p.evaluate(()=>Object.defineProperty(window,'EyeDropper',{configurable:true,value:undefined}))
 const overlay=p.getByRole('group',{name:'画布吸管取色',exact:true})
 await eye.click();await overlay.waitFor();await p.keyboard.press('Escape');await overlay.waitFor({state:'hidden'})
 assert.equal(await rev(),startRev)
 await eye.click();await overlay.waitFor();await clickWorld(p,-150,144)
 await untilRows(p,r=>get(r,ids.text).color.toLowerCase()==='#a53865','scene-only sampled actual swatch')
 await overlay.waitFor({state:'hidden'})
 const final=await dbRows(p);assert.equal(get(final,ids.swatch).fill,'#a53865')
})

test('一次批量格式刷只生成一条撤销记录，回退还原每个目标自己的样式', {timeout:85000},async t=>{
 const {page:p,ids}=await stylePage(t,'brush'),b=await dbRows(p)
 const fields=n=>[n.color,n.fontSize,n.bold,n.text,n.x,n.y,n.width,n.height,n.z]
 const original=id=>fields(get(b,id)),style=fields(get(b,ids.source)).slice(0,3)
 await pickNode(p,ids.source);await button(p,'格式刷').click();await button(p,'选择一批').click()
 await pickNode(p,ids.target);await p.keyboard.down('Shift');try{await pickNode(p,ids.other)}finally{await p.keyboard.up('Shift')}
 await button(p,'应用到选区').click()
 const modified=await untilRows(p,r=>[ids.target,ids.other].every(id=>get(r,id).color===style[0]),'batch applied')
 for(const id of [ids.target,ids.other])assert.deepEqual(fields(get(modified,id)),[...style,...original(id).slice(3)])
 await history(p,'撤销');const back=await untilRows(p,r=>[ids.target,ids.other].every(id=>get(r,id).color===get(b,id).color),'one global undo')
 for(const id of [ids.target,ids.other,ids.locked])assert.deepEqual(fields(get(back,id)),original(id))
 await history(p,'重做');await untilRows(p,r=>[ids.target,ids.other].every(id=>get(r,id).color===style[0]),'one grouped redo')
})

test('1440px 真实运行十五种节点轮廓的样板：可见文字与形状共存，菱形无填充', {timeout:65000},async t=>{
 const {page:p,ids}=await stylePage(t,'gallery')
 await button(p,'适应全部').click();await idleFrame(p)
 const paths=p.locator('[data-mind-outline]');assert.equal(await paths.count(),15)
 const diamond=node(p,ids.m5);assert.equal(await diamond.locator('[data-mind-outline]').getAttribute('fill'),'none')
 assert.equal(await diamond.locator('.canvas-object-text').textContent(),'菱形')
 for(const label of ['三角形','星形','对话气泡','云朵','圆柱体'])assert.equal(await p.getByRole('button',{name:'导图节点：'+label,exact:true}).count(),1)
 await shot(p,'50-05-outline-gallery')
})
