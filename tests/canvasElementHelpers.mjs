import assert from 'node:assert/strict'
import { surface,button,named,idleFrame,pose,rect } from './canvasBrowserHelpers.mjs'

export const nodes=p=>p.locator('.canvas-node[data-canvas-node-id]')
export const node=(p,id)=>p.locator('.canvas-node[data-canvas-node-id="'+id+'"]')
export const editor=p=>p.getByRole('textbox',{name:'对象正文',exact:true})
export const tool=(p,label)=>button(p,label+'工具')
export const selected=p=>p.locator('[data-selection-id]')
export const historyButton=(p,action)=>button(p,action)
export async function rows(p){
  return p.evaluate(async()=>{
    const req=q=>new Promise((r,j)=>{q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error)})
    const d=await req(indexedDB.open('orbit.canvas'))
    try{const names=['boards','views','nodes','assets'],tx=d.transaction(names)
      const records=await Promise.all(names.map(n=>req(tx.objectStore(n).getAll())))
      return Object.fromEntries(names.map((n,i)=>[n,records[i].map(v=>n==='assets'?{...v,blob:v.blob?.size,preview:v.preview?.size}:v)]))
    }finally{d.close()}
  })
}
export async function waitCount(p,count){
  const deadline=Date.now()+12000
  let current
  do{
    current=(await rows(p)).nodes.length;if(current===count)break
    if(Date.now()>=deadline)assert.equal(current,count,'node count did not settle')
    await p.waitForTimeout(25)
  }while(true)
  await named(p).waitFor()
}
export async function point(p,x,y){
  const v=await pose(p),r=await rect(p)
  return {x:r.x+r.width/2+(x-v.cx)*v.scale,y:r.y+r.height/2+(y-v.cy)*v.scale}
}
export async function clickWorld(p,x,y,count=1){const q=await point(p,x,y);if(count===2)await p.mouse.dblclick(q.x,q.y);else await p.mouse.click(q.x,q.y);await idleFrame(p)}
export async function dragScreen(p,a,b,steps=8){
  await p.mouse.move(a.x,a.y);await p.mouse.down()
  await p.mouse.move(b.x,b.y,{steps});await p.mouse.up();await idleFrame(p)
}
export async function dragWorld(p,a,b){await dragScreen(p,await point(p,a.x,a.y),await point(p,b.x,b.y))}
export async function textAt(p,label,title,x,y,count){
  await tool(p,label).click();await clickWorld(p,x,y);const ed=editor(p);await ed.waitFor()
  await ed.fill(title);await button(p,'提交正文').click();await ed.waitFor({state:'hidden'})
  await waitCount(p,count)
  return (await rows(p)).nodes.find(n=>n.kind===(label==='文字'?'text':'note')&&JSON.stringify(n).includes(title.split('\n')[0]))
}
export async function makeImages(p){
  // Browser-rendered synthetic vector-like truck reference drawings; no private data.
  const data=await p.evaluate(()=>{
    function render(color,bodystyle,fmt){
      const c=document.createElement('canvas');c.width=480;c.height=260
      const g=c.getContext('2d');g.fillStyle='#e5ebee';g.fillRect(0,0,480,260)
      g.strokeStyle='#9aa8ae';g.lineWidth=1
      for(let x=0;x<480;x+=32){g.beginPath();g.moveTo(x,0);g.lineTo(x,260);g.stroke()}
      g.fillStyle='#b8c7cf';g.fillRect(0,193,480,67)
      g.fillStyle=color
      g.beginPath();g.moveTo(38,98);g.lineTo(239,98);g.lineTo(270,52);g.lineTo(405,bodystyle?52:74);g.lineTo(446,132);g.lineTo(446,184);g.lineTo(38,184);g.closePath();g.fill()
      g.fillStyle='#183244';g.fillRect(281,78,110,49);g.fillRect(408,131,26,12)
      g.fillStyle='#d9eeee';g.fillRect(427,134,16,11);g.fillStyle='#27313a'
      for(const x of [110,345]){g.beginPath();g.arc(x,185,34,0,Math.PI*2);g.fill()}
      g.fillStyle='#8799a1';for(const x of [110,345]){g.beginPath();g.arc(x,185,14,0,Math.PI*2);g.fill()}
      if(fmt==='image/jpeg'){
        // Store this camera frame rotated 90° counter-clockwise; EXIF orientation 6
        // should rotate the decoded frame clockwise so the reference is upright.
        const raw=document.createElement('canvas');raw.width=c.height;raw.height=c.width
        const rr=raw.getContext('2d');rr.translate(0,raw.height);rr.rotate(-Math.PI/2);rr.drawImage(c,0,0)
        return raw.toDataURL(fmt,.88).split(',')[1]
      }
      return c.toDataURL(fmt,.88).split(',')[1]
    }
    return {png:render('#356e80',0,'image/png'),jpeg:render('#a66e44',1,'image/jpeg'),webp:render('#6c947d',1,'image/webp')}
  })
  const a=Buffer.from(data.png,'base64'),jpeg=Buffer.from(data.jpeg,'base64'),webp=Buffer.from(data.webp,'base64')
  // Minimal legal EXIF APP1 orientation 6 (stored portrait, displayed landscape).
  const exif=Buffer.from([0xff,0xe1,0,34,69,120,105,102,0,0,73,73,42,0,8,0,0,0,1,0,18,1,3,0,1,0,0,0,6,0,0,0,0,0,0,0])
  const rotated=Buffer.concat([jpeg.subarray(0,2),exif,jpeg.subarray(2)])
  return {png:{name:'合成卡车正侧图.png',mimeType:'image/png',buffer:a},jpeg:{name:'合成旋转参考图.jpg',mimeType:'image/jpeg',buffer:rotated},webp:{name:'合成概念图.webp',mimeType:'image/webp',buffer:webp}}
}
export async function injectImage(p,event,fixture,x=0,y=0){
  const q=await point(p,x,y),data=await p.evaluateHandle(({f,q,event})=>{
    const bytes=Uint8Array.from(atob(f.base64),c=>c.charCodeAt(0)),dt=new DataTransfer()
    dt.items.add(new File([bytes],f.name,{type:f.mimeType}))
    return dt
  },{f:{...fixture,buffer:undefined,base64:fixture.buffer.toString('base64')},q,event})
  try{if(event==='drop'){
    await surface(p).dispatchEvent('dragover',{dataTransfer:data,clientX:q.x,clientY:q.y})
    await surface(p).dispatchEvent('drop',{dataTransfer:data,clientX:q.x,clientY:q.y})
  }else{
    await surface(p).focus()
    await surface(p).evaluate((el,dt)=>{const e=new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true});if(!e.clipboardData?.files.length)throw Error('missing clipboard image fixture');el.dispatchEvent(e)},data)
  }}finally{await data.dispose()}
}
export async function quotaFault(p,store,active){
  await p.evaluate(({store,active})=>{
    if(!window.qaStoreReject){
      window.qaStoreReject={}
      for(const op of ['add','put','delete']){
        const original=IDBObjectStore.prototype[op]
        IDBObjectStore.prototype[op]=function(...args){
          if(this.transaction.db.name==='orbit.canvas'&&window.qaStoreReject[this.name])
            throw new DOMException('Synthetic quota fault','QuotaExceededError')
          return original.apply(this,args)
        }
      }
    }
    window.qaStoreReject[store]=active
  },{store,active})
}
export async function select(p,id){await node(p,id).focus();await p.locator('[data-selection-id="'+id+'"]').waitFor()}
export async function menu(p,name){await button(p,'更多操作').click();await button(p,name).click()}
