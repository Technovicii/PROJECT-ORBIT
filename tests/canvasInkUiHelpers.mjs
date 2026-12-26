// Synthetic pointer devices in a real, offline production page. No application test API.
import assert from 'node:assert/strict'
import {profile} from './browserProfile.mjs'
import {fixturePage} from './reminderFixture.mjs'
import {attachService} from './canvasBoardManagementHelpers.mjs'
import {button,surface,start,open,named,idleFrame,rect,pose,card} from './canvasBrowserHelpers.mjs'
import {get,untilRows} from './canvasV4UiHelpers.mjs'

export async function inkPage(t,scenario='blank',width=1440){
  const session=await profile(t,width,false),p=session.page
  await p.setViewportSize({width,height:width===320?720:900})
  await p.emulateMedia({colorScheme:width===320?'dark':'light',reducedMotion:'reduce'})
  await fixturePage(p);await attachService(p)
  const id=await p.evaluate(async scenario=>{
    const b=await ops.createBoard(scenario==='stress'?'1,000 笔 · 长笔迹验收':'手写与机械设计标注')
    if(scenario==='stress'){
      const changes=Array.from({length:1000},(_,i)=>{
        const row=Math.floor(i/50),col=i%50
        const s=ops.createNode('stroke',b.id,{x:-500+col*19,y:90+row*12},i)
        return {before:null,after:{...s,width:11,height:8,brush:{...s.brush,width:2,pressure:false},paths:[[{x:2,y:5,p:.5},{x:5,y:2,p:.5},{x:9,y:6,p:.5}]]}}
      })
      await ops.commitScene(b.id,b.revision,{changes})
    }
    return b.id
  },scenario)
  await start(p);await open(p,id);await named(p).waitFor()
  if(await button(p,'关闭操作提示').isVisible())await button(p,'关闭操作提示').click()
  await idleFrame(p)
  return {...session,id}
}
export async function screenPoints(p,xy){
  const r=await rect(p),v=await pose(p)
  return xy.map(([x,y,pressure=.5])=>({x:r.x+r.width/2+(x-v.cx)*v.scale,y:r.y+r.height/2+(y-v.cy)*v.scale,pressure}))
}
// Protocol events traverse Chromium hit-testing/capture and the application's normal pointer handlers.
export async function device(p,kind='pen'){
  const cdp=await p.context().newCDPSession(p)
  const send=(type,a,buttons,button)=>cdp.send('Input.dispatchMouseEvent',{
    type,x:a.x,y:a.y,button,buttons,pointerType:kind,force:buttons?(a.pressure??.5):0,
    ...(type==='mousePressed'||type==='mouseReleased'?{clickCount:1}:{})
  })
  return {cdp,down:a=>send('mousePressed',a,1,'left'),move:a=>send('mouseMoved',a,1,'none'),
    up:a=>send('mouseReleased',a,0,'left'),dispose:()=>cdp.detach()}
}
export async function draw(p,points,{kind='pen',hold,mid}={}){
  const screen=await screenPoints(p,points)
  if(kind==='mouse'){
    // Use Playwright's page mouse (positioned hover before press); CDP is only
    // necessary for pen pressure. Do not swap Chromium's emulated mouse device mid-drag.
    await p.mouse.move(screen[0].x,screen[0].y);await p.mouse.down()
    try{
      for(const item of screen.slice(1))await p.mouse.move(item.x,item.y)
      if(mid)await mid()
      if(hold)await p.waitForTimeout(hold)
    }finally{await p.mouse.up()}
  }else{
    const driver=await device(p,kind)
    try{
      await driver.down(screen[0])
      for(const item of screen.slice(1))await driver.move(item)
      if(mid)await mid()
      if(hold)await p.waitForTimeout(hold)
      await driver.up(screen.at(-1))
    }finally{await driver.dispose()}
  }
  await idleFrame(p)
}
export async function inkTool(p,tool='pen'){
  await surface(p).focus();await p.keyboard.press(tool==='pen'?'b':'e')
  await p.locator('.canvas-editor[data-tool="'+tool+'"]').waitFor()
}
export async function setting(p,label){
  const control=p.getByRole('button',{name:label,exact:true})
  if(!await control.isVisible())await p.getByRole('button',{name:/^(画笔设置|橡皮擦设置)$/}).click()
  await control.click()
}
export async function hideSettings(p){
  const header=p.getByRole('button',{name:/^(画笔设置|橡皮擦设置)$/})
  if(await header.isVisible()&&await header.getAttribute('aria-expanded')==='true')await header.click()
}
export const strokes=r=>r.nodes.filter(n=>n.kind==='stroke')
export const nstrokes=(p,n)=>untilRows(p,r=>strokes(r).length===n,'expected '+n+' strokes')
export const points=n=>n.paths.flat().map(a=>[a.x+n.x,a.y+n.y,a.p])
export const exactInk=n=>({x:n.x,y:n.y,width:n.width,height:n.height,brush:n.brush,paths:n.paths,z:n.z})
export const exactAt=(rs,id)=>exactInk(get(rs,id))
export async function history(p,name){await button(p,name).click();await idleFrame(p)}
export async function layerAction(p,id,label){
  if(!await button(p,'收起图层面板').isVisible())await button(p,'图层').click()
  await button(p.locator('[data-layer-id="'+id+'"]').first(),label).click()
  await button(p,'收起图层面板').click()
}
export async function menuAction(p,id,name){
  await button(card(p,id),'更多操作').click();await p.getByRole('menuitem',{name,exact:true}).click()
}
export async function thumb(p,id){
  await card(p,id).locator('[data-thumbnail-state=ready]').waitFor()
  return card(p,id).locator('img').first().evaluate(async el=>{
    await el.decode();const c=document.createElement('canvas');c.width=el.naturalWidth;c.height=el.naturalHeight
    const ctx=c.getContext('2d');ctx.drawImage(el,0,0)
    return {data:c.toDataURL(),width:c.width,height:c.height}
  })
}
export async function stats(p){
  await p.evaluate(()=>{
    const seen=new WeakSet(),s=window.inkQa={writes:0,commits:0,frames:[],gestureFrames:[],capturing:false,upAt:null,commitAt:null}
    window.addEventListener('pointerdown',()=>{s.capturing=true;s.gestureFrames=[];s.lastGesture=null},{capture:true})
    window.addEventListener('pointerup',()=>{s.capturing=false;s.upAt=performance.now()},{capture:true})
    for(const method of ['put','add','delete']){
      const fn=IDBObjectStore.prototype[method]
      IDBObjectStore.prototype[method]=function(...args){
        if(this.transaction.db.name==='orbit.canvas'&&this.name==='nodes'){
          s.writes++;const tx=this.transaction
          if(!seen.has(tx)){seen.add(tx);tx.addEventListener('complete',()=>{s.commits++;s.commitAt=performance.now()},{once:true})}
        }
        return fn.apply(this,args)
      }
    }
    let last
    function tick(ts){if(s.done)return;if(last!==undefined)s.frames.push(ts-last);last=ts;if(s.capturing){if(s.lastGesture!=null)s.gestureFrames.push(ts-s.lastGesture);s.lastGesture=ts}requestAnimationFrame(tick)}
    requestAnimationFrame(tick)
  })
}
export async function sampleScreen(p,coords){
  const q=await screenPoints(p,coords),buf=await p.screenshot({animations:'disabled',scale:'css'})
  return p.evaluate(async ({q,base64})=>{
    const img=new Image();img.src='data:image/png;base64,'+base64;await img.decode()
    const c=document.createElement('canvas');c.width=img.width;c.height=img.height;const g=c.getContext('2d');g.drawImage(img,0,0)
    return q.map(({x,y})=>[...g.getImageData(Math.round(x),Math.round(y),1,1).data].slice(0,3))
  },{q,base64:buf.toString('base64')})
}
export const touch=(cdp,type,list)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:list.map(({x,y,id=1})=>({id,x,y,radiusX:3,radiusY:3,force:.4}))})
export async function touchSession(p){
  const c=await p.context().newCDPSession(p)
  await c.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:5});return c
}
export function mostlyEqual(a,b,tol=7){assert.ok(a.every((v,i)=>Math.abs(v-b[i])<=tol),JSON.stringify({a,b,tol}))}

// Optional acceptance artifact. Clocked CDP frames are the real viewport, not re-drawn gestures.
// ffmpeg is an optional QA machine utility, never a project/runtime dependency.
export async function beginTouchRecording(p){
  const dir=process.env.ORBIT_INK_RECORDING_DIR
  if(!dir)return async()=>{}
  const {mkdir,mkdtemp,writeFile}=await import('node:fs/promises')
  const {join}=await import('node:path'),{tmpdir}=await import('node:os')
  const {promisify}=await import('node:util'),{execFile}=await import('node:child_process')
  await mkdir(dir,{recursive:true})
  const folder=await mkdtemp(join(tmpdir(),'orbit45-capture-')),c=await p.context().newCDPSession(p)
  const frames=[],writes=[]
  c.on('Page.screencastFrame',event=>{
    void c.send('Page.screencastFrameAck',{sessionId:event.sessionId}).catch(()=>{})
    if(frames.length>=240)return
    const file=String(frames.length).padStart(3,'0')+'.jpg'
    frames.push({file,time:event.metadata.timestamp});writes.push(writeFile(join(folder,file),Buffer.from(event.data,'base64')))
  })
  await c.send('Page.startScreencast',{format:'jpeg',quality:80,maxWidth:320,maxHeight:720,everyNthFrame:1})
  return async()=>{
    try{
      await c.send('Page.stopScreencast');await Promise.all(writes);assert.ok(frames.length>=2,'captured gesture frames')
      const list=frames.flatMap((f,i)=>["file '"+f.file+"'",'duration '+Math.max(.035,Math.min(3,(frames[i+1]?.time??f.time+.5)-f.time)).toFixed(4)]).join('\n')
      await writeFile(join(folder,'timeline.txt'),list+"\nfile '"+frames.at(-1).file+"'\n")
      await promisify(execFile)('ffmpeg',['-loglevel','error','-nostdin','-y','-f','concat','-safe','0','-i',join(folder,'timeline.txt'),'-pix_fmt','yuv420p','-c:v','libx264','-threads','1','-preset','veryfast','-movflags','+faststart',join(dir,'45-touch.mp4')])
    }finally{await c.detach()}
  }
}
