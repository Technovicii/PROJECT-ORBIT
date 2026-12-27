// Independent #63 acceptance; synthetic equations and dimensions, local production assets only.
import assert from 'node:assert/strict'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import test from 'node:test'
import {origin,profile} from './browserProfile.mjs'
import {computePlot,defaults,compileCurve} from '../src/laboratory/tools/plot/model.ts'
import {compute} from '../src/laboratory/tools/matrix/model.ts'
import {spurGear,train,shaft,convertLengthPower} from '../src/laboratory/tools/engineering/mechanics.ts'

const near=(a,b,tol=1e-9)=>assert.ok(Number.isFinite(a)&&Math.abs(a-b)<=tol*Math.max(1,Math.abs(b)),a+' != '+b)
const v={left:-4,right:4,bottom:-20,top:20,width:775,height:400}
function curves(a,b,view=v){return computePlot({curves:defaults.map((c,i)=>({...c,expr:i?b:a})),view,angle:'RAD',params:{},quick:false,pair:['first','second']})}
test('#63 independent numeric references: translated tangent / disjoint curves, asymptote gaps and signed polar radius',()=>{
  const out=curves('(x-.1234567)^2','0')
  assert.equal(out.roots.length,1);near(out.roots[0][0],.1234567)
  assert.equal(curves('1e10+(x-.1234567)^2','1e10-0.00009',{...v,bottom:1e10-1,top:1e10+6}).roots.length,0)
  for(const pole of [0,.12795]){
    const split=curves('1/(x-'+pole+')','0')
    assert.equal(split.roots.length,0)
    assert.ok(split.rows[0].paths.some(path=>path.some(([x])=>x<pole))&&split.rows[0].paths.some(path=>path.some(([x])=>x>pole)))
    for(const path of split.rows[0].paths)assert.ok(path.every(([x])=>x<pole)||path.every(([x])=>x>pole))
  }
  for(const mode of ['RAD','DEG']){
    const polar=compileCurve({...defaults[0],expr:'-1-cos(θ)',kind:'polar'},mode,{},v)
    for(const theta of [0,.5,1,2,3,4,5]){
      const t=mode==='RAD'?theta:theta*180/Math.PI,[x,y]=polar.at(t),r=-1-Math.cos(theta)
      near(x,r*Math.cos(theta));near(y,r*Math.sin(theta))
    }
  }
})
test('#63 independent numeric references: integer 2×2 inverses, compound gear train, annular geometry and powered units',()=>{
  const input=g=>g.map(row=>row.map(String))
  for(let i=-5;i<=5;i++)for(let j=-5;j<=5;j++){
    const a=[[i,j],[j+1,2-i]],[[s,t],[u,w]]=a,d=s*w-u*t
    near(compute('detA',input(a),[],'').values[0][0],d)
    if(!d){assert.throws(()=>compute('invA',input(a),[],''),/奇异/);continue}
    const m=compute('invA',input(a),[],'').values
    for(let r=0;r<2;r++)for(let c=0;c<2;c++)near(a[r][0]*m[0][c]+a[r][1]*m[1][c],+(r===c))
  }
  const g=spurGear(2,20,20);near(g.d,40);near(g.da,44);near(g.df,35);near(g.db,40*Math.cos(Math.PI/9));near(g.p,2*Math.PI)
  const tr=train([{driver:20,driven:40},{driver:15,driven:45}],1200);near(tr.ratio,6);near(tr.output,200);assert.equal(tr.same,true)
  for(const d of [0,5,12,19]){
    const x=shaft(20,d),unit=shaft(2,d/10)
    const radii=[10,d/2],disk=r=>({a:Math.PI*r*r,I:Math.PI*r**4/4}),[O,H]=radii.map(disk)
    for(const [key,p,expected] of [['area',2,O.a-H.a],['I',4,O.I-H.I],['J',4,2*(O.I-H.I)],['W',3,(O.I-H.I)/10]]){
      near(x[key],expected);near(convertLengthPower(x[key],'mm','cm',p),unit[key]);near(convertLengthPower(unit[key],'cm','mm',p),x[key])
    }
  }
})
const btn=(p,s)=>p.getByRole('button',{name:s,exact:true}),field=(p,s)=>p.getByLabel(s,{exact:true})
const shotDir=process.env.ORBIT_LAB_V3_SCREENSHOTS
async function shot(p,name,anchor){
  if(!shotDir)return;await mkdir(shotDir,{recursive:true});await p.evaluate(()=>document.fonts.ready)
  if(anchor)await anchor.scrollIntoViewIfNeeded()
  await p.screenshot({path:join(shotDir,name+'.png'),animations:'disabled'})
}
async function size(p,n){
  await p.setViewportSize({width:n,height:n===320?760:960})
  await p.emulateMedia({colorScheme:n===320?'dark':'light',reducedMotion:'reduce'})
  await btn(p,n<900?'打开导航':'隐藏侧边栏').waitFor()
  const a=await p.evaluate(()=>{const m=document.querySelector('main');return [innerWidth,document.documentElement.scrollWidth,m.clientWidth,m.scrollWidth]})
  assert.ok(a[1]<=a[0]+1&&a[3]<=a[2]+1,'page or main unexpectedly overflows: '+a)
}
async function open(t){
  const {page:p,context}=await profile(t,1440,false),ex=[],net=[]
  p.on('pageerror',e=>ex.push(e.message))
  await p.addInitScript(()=>{
    Object.defineProperty(window,'showSaveFilePicker',{value:undefined,configurable:true})
    const W=Worker, live=new Set(), urls=new Map(),create=URL.createObjectURL.bind(URL),revoke=URL.revokeObjectURL.bind(URL)
    let peak=0,starts=0
    window.Worker=class extends W{
      constructor(...args){super(...args);live.add(this);starts++;peak=Math.max(peak,live.size)}
      terminate(){live.delete(this);return super.terminate()}
    }
    URL.createObjectURL=blob=>{const s=create(blob);urls.set(s,blob.type);return s}
    URL.revokeObjectURL=s=>{urls.delete(s);return revoke(s)}
    window.orbitV3Resources=()=>({live:live.size,starts,peak,media:[...urls.values()].filter(type=>type.startsWith('image/')).length})
  })
  await p.goto(origin);await p.locator('.module-card[data-module=laboratory]').click({timeout:45000})
  await btn(p,'准备离线使用').click();await p.getByText('本页工具资源已就绪，可断网使用。',{exact:true}).waitFor({timeout:90000})
  await context.route(/^https?:/,r=>{net.push(r.request().method()+' '+r.request().resourceType());return r.abort()})
  t.after(()=>{assert.deepEqual(ex,[]);assert.deepEqual(net,[],'prepared tools should not need even their own application host')})
  return p
}
async function enter(p,search,id){await field(p,'搜索工具').fill(search);await p.locator('[data-tool-entry='+id+']').click()}
async function back(p){await btn(p,'工具实验室').click();await field(p,'搜索工具').waitFor()}
async function download(p,name){const [dl]=await Promise.all([p.waitForEvent('download',{timeout:30000}),btn(p,name).click()]);assert.equal(await dl.failure(),null);return readFile(await dl.path())}

test('#63 independent production plot: offline search, two intersections, keyboard parameter, polar plot-only exports and navigation cleanup',async t=>{
  const p=await open(t);await enter(p,'极坐标','plot')
  const plot=p.locator('svg[aria-label="函数绘图区"]'),ready=p.locator('svg[aria-label="函数绘图区"][data-ready="true"]')
  await ready.waitFor({timeout:45000});await btn(p,'计算交点').click()
  const roots=p.getByRole('list',{name:'近似交点'});await roots.locator('li').nth(1).waitFor({timeout:45000})
  const coords=(await roots.locator('li').allTextContents()).map(line=>{
    const part=line.match(/[（(]([^）)]+)[）)]/u)?.[1]??line
    return part.match(/[-+−]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi)?.map(n=>Number(n.replace('−','-')))
  })
  assert.equal(coords.length,2);near(coords[0][0],0,1e-6);near(coords[0][1],0,1e-6);near(coords[1][0],2);near(coords[1][1],4)
  await size(p,1440);await shot(p,'01-plot-intersections',plot)
  await field(p,'表达式 1').fill('a*x^2');const slider=p.getByRole('slider',{name:'参数 a 滑杆',exact:true})
  await slider.waitFor();await slider.focus();const initial=await slider.inputValue();await slider.press('ArrowRight')
  assert.notEqual(await slider.inputValue(),initial);await ready.waitFor({timeout:45000})
  await field(p,'坐标类型 1').selectOption('polar');await field(p,'表达式 1').fill('1+cos(θ)');await ready.waitFor({timeout:45000})
  const polarRead=field(p,'极坐标读数')
  assert.match(await polarRead.innerText(),/θ = 0.*r = 2.*x = 2.*y = 0/)
  await shot(p,'02-plot-polar-desktop',plot)
  for(const w of [900,899,320])await size(p,w)
  await btn(p,'复位视图').click();await ready.waitFor();await shot(p,'03-plot-polar-320',plot)
  await size(p,1440);await ready.waitFor()
  const summary=p.locator('summary').filter({hasText:'导出图像'});await summary.click()
  const svg=await download(p,'导出 SVG'),png=await download(p,'导出 PNG')
  const parsed=await p.evaluate(s=>{const d=new DOMParser().parseFromString(s,'image/svg+xml');return {root:d.documentElement.localName,paths:d.querySelectorAll('path,polyline').length,html:d.querySelectorAll('input,button,foreignObject,script').length,text:d.documentElement.textContent}},svg.toString('utf8'))
  assert.equal(parsed.root,'svg');assert.ok(parsed.paths>0);assert.equal(parsed.html,0);assert.doesNotMatch(parsed.text,/清空此组|工具实验室|复位视图/);assert.match(parsed.text,/1\+cos\(θ\)/)
  assert.deepEqual([...png.subarray(0,8)],[137,80,78,71,13,10,26,10]);assert.ok(png.readUInt32BE(16)>100&&png.readUInt32BE(20)>100)
  const colorCounts=await p.evaluate(async bytes=>{
    const bitmap=await createImageBitmap(new Blob([Uint8Array.from(atob(bytes),x=>x.charCodeAt(0))],{type:'image/png'}))
    try{const canvas=new OffscreenCanvas(bitmap.width,bitmap.height),ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0)
      const px=ctx.getImageData(0,0,bitmap.width,bitmap.height).data,count=[0,0]
      for(let i=0;i<px.length;i+=4){if(px[i+2]-px[i]>75&&px[i+1]-px[i]>35)count[0]++;if(px[i]-px[i+2]>80&&px[i]-px[i+1]>40)count[1]++}
      return count}finally{bitmap.close()}
  },png.toString('base64'))
  assert.ok(colorCounts.every(n=>n>60),'PNG must contain both distinct plotted curve colours, not just axes/grid: '+colorCounts)
  if(shotDir){await writeFile(join(shotDir,'合成极坐标-当前视图.svg'),svg);await writeFile(join(shotDir,'合成极坐标-当前视图.png'),png)}
  await back(p);await p.waitForFunction(()=>window.orbitV3Resources().live===0&&window.orbitV3Resources().media===0,undefined,{timeout:45000})
  const metrics=await p.evaluate(()=>window.orbitV3Resources());assert.ok(metrics.starts>0)
  t.diagnostic(JSON.stringify({svgBytes:svg.length,pngBytes:png.length,...metrics}))
})

test('#63 independent production matrix and engineering: exact examples, stale results, input dimensions and powered unit switching',async t=>{
  const p=await open(t);await enter(p,'线性代数','matrix')
  const op=field(p,'矩阵运算'),run=btn(p,'计算矩阵'),table=p.getByRole('table',{name:'矩阵计算结果'})
  const vals=async()=>{await table.waitFor();return table.locator('tr').evaluateAll(rows=>rows.map(row=>[...row.cells].map(c=>Number(c.textContent))))}
  await op.selectOption('detA');await run.click();assert.deepEqual(await vals(),[[-2]])
  await op.selectOption('invA');await run.click();const inv=await vals()
  for(const [r,c,x] of [[0,0,-2],[0,1,1],[1,0,1.5],[1,1,-.5]])near(inv[r][c],x)
  await size(p,1440);await shot(p,'04-matrix-inverse',table)
  await btn(p,'写回 B').click();await op.selectOption('ab');await run.click()
  for(const [i,row] of (await vals()).entries())for(const [j,x] of row.entries())near(x,+(i===j))
  await field(p,'A 第 2 行第 1 列').fill('2');await op.selectOption('invA');await run.click()
  await p.getByRole('alert').filter({hasText:'奇异'}).waitFor();assert.equal(await table.count(),0)
  await field(p,'A 第 2 行第 2 列').fill('4.0000000001');await run.click();await table.waitFor();await p.getByRole('status').filter({hasText:'接近奇异'}).waitFor()
  for(const w of [900,899,320])await size(p,w)
  await shot(p,'05-matrix-near-singular-320',table)
  await back(p);await enter(p,'传动比','engineering');await size(p,1440)
  const result=field(p,'工程计算结果')
  const get=async(label)=>{const dt=result.locator('dt').filter({hasText:label});await dt.first().waitFor();return dt.first().evaluate(el=>el.nextElementSibling.textContent)}
  const num=async(label)=>{const value=await get(label);return Number(value.match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/i)?.[0])}
  near(await num('分度圆直径'),40);near(await num('齿顶圆直径'),44);near(await num('齿根圆直径'),35)
  await shot(p,'06-spur-gear',result)
  await btn(p,'多级传动比').click();near(await num('总传动比'),6);near(await num('输出转速'),200);assert.match(await get('相对输入方向'),/同向/)
  await shot(p,'07-two-stage-gears',result)
  await btn(p,'圆轴截面').click()
  near(await num('截面积'),100*Math.PI,1e-5);near(await num('极惯性矩'),5000*Math.PI,1e-5)
  await field(p,'内径 d').fill('10');near(await num('截面积'),75*Math.PI,1e-5)
  await field(p,'结果长度单位').selectOption('cm');near(await num('截面积'),.75*Math.PI,1e-5);near(await num('极惯性矩'),Math.PI*(16-1)/32,1e-5)
  assert.match(await get('极惯性矩'),/cm⁴/);await shot(p,'08-hollow-shaft-units',result)
  for(const w of [900,899,320])await size(p,w)
  await shot(p,'09-shaft-320',result)
  await field(p,'内径 d').fill('20')
  await p.getByRole('alert').filter({hasText:'内径'}).waitFor();assert.equal(await result.locator('dd').count(),0,'invalid field must not leave results in their previous state')
  await back(p)
})

test('#63 independent production plot: six curves, continuous pointer movement, wheel zoom and immediate re-entry',async t=>{
  const p=await open(t);await enter(p,'极坐标','plot')
  const plot=p.locator('svg[aria-label="函数绘图区"]'),ready=p.locator('svg[aria-label="函数绘图区"][data-ready="true"]')
  await ready.waitFor({timeout:45000})
  const more=btn(p,'＋ 添加曲线')
  const exprs=['sin(x)','cos(2*x)','x/3','sqrt(abs(x))']
  for(const [i,e] of exprs.entries()){await more.click();await field(p,'表达式 '+(i+3)).fill(e)}
  assert.ok(await more.isDisabled())
  await ready.waitFor({timeout:45000});await plot.scrollIntoViewIfNeeded()
  const count=()=>plot.locator('[data-layer=curves] path[d]').count()
  assert.equal(await count(),6)
  const before=await plot.locator('[data-curve=first]').getAttribute('d')
  const rect=await plot.boundingBox();assert.ok(rect.width>50&&rect.height>50)
  const x=rect.x+rect.width*.5,y=rect.y+rect.height*.5
  const start=performance.now()
  await p.mouse.move(x,y);await p.mouse.down()
  for(let i=0;i<5;i++)await p.mouse.move(x+(i+1)*9,y+(i%2?12:-10),{steps:6})
  await p.mouse.up();await ready.waitFor({timeout:45000})
  const newPath=await plot.locator('[data-curve=first]').getAttribute('d')
  assert.notEqual(newPath,before)
  await p.mouse.wheel(0,-160)
  await p.waitForFunction(s=>{const g=document.querySelector('svg[aria-label="函数绘图区"][data-ready="true"]');return g&&g.querySelector('[data-curve=first]')?.getAttribute('d')!==s},newPath,{timeout:45000})
  assert.equal(await count(),6)
  // Queue another real expression and immediately navigate away. Old workers must not
  // publish over a new tool or remain alive after the component unmounts.
  await field(p,'表达式 4').fill('sin(x*1700)')
  await back(p);await enter(p,'线性代数','matrix');await p.waitForFunction(()=>window.orbitV3Resources().live===0)
  await btn(p,'计算矩阵').click();await p.getByRole('table',{name:'矩阵计算结果'}).waitFor()
  await back(p);await enter(p,'极坐标','plot');await ready.waitFor({timeout:45000});assert.equal(await count(),6)
  await back(p);await p.waitForFunction(()=>window.orbitV3Resources().live===0)
  const resource=await p.evaluate(()=>window.orbitV3Resources());assert.ok(resource.starts>=2)
  t.diagnostic(JSON.stringify({curves:6,mouseMoves:30,fromFirstPointerToReloadMs:Math.round(performance.now()-start),...resource}))
})
