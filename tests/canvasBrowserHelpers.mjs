// Black-box acceptance helpers. Observe only the production UI/its own IndexedDB.
// Geometry probes and failure instrumentation are injected by tests, never shipped.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { origin } from './browserProfile.mjs'
export const button=(p,name)=>p.getByRole('button',{name,exact:true})
export const surface=p=>p.getByLabel('画布交互区',{exact:true})
export const nameField=p=>p.getByRole('textbox',{name:'画布名称',exact:true})
export const card=(p,id)=>p.locator('article[data-board-id="'+id+'"]')
export const nav=(p,id)=>p.getByRole('navigation',{name:'主导航'}).getByRole('button',{name:new RegExp('^'+id)})
export const named=p=>p.getByText('已保存',{exact:true}).first()
export async function start(p){
  await p.goto(origin);await p.locator('.module-card[data-module="canvas"]').click({timeout:45000})
  await button(p,'新建画布').first().waitFor()
}
export async function create(p,title){
  await button(p,'新建画布').first().click()
  const f=nameField(p);await f.waitFor()
  assert.equal(await f.evaluate(el=>el.value.substring(el.selectionStart,el.selectionEnd)),'未命名画布')
  await f.fill(title);await f.press('Enter');await surface(p).waitFor();await f.waitFor({state:'hidden'})
  await named(p).waitFor()
}
export async function back(p){await button(p,'返回画布列表').click();await button(p,'新建画布').first().waitFor()}
export async function open(p,id){await button(card(p,id),'打开').click();await surface(p).waitFor()}
export async function idleFrame(p){await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)) ))}
export async function readRows(p){
  return p.evaluate(async()=>{
    const request=q=>new Promise((r,j)=>{q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error)})
    const db=await request(indexedDB.open('orbit.canvas'))
    try{const tx=db.transaction(['boards','views'])
      const [boards,views]=await Promise.all(['boards','views'].map(n=>request(tx.objectStore(n).getAll())))
      return {boards,views,version:db.version}
    }finally{db.close()}
  })
}
export async function rect(p){const r=await surface(p).boundingBox();assert.ok(r?.width>0&&r.height>0);return r}
export async function pose(p){
  await idleFrame(p)
  return p.locator('.canvas-world').evaluate(e=>{
    const s=document.querySelector('.canvas-surface').getBoundingClientRect()
    const m=new DOMMatrixReadOnly(getComputedStyle(e).transform)
    return {cx:(s.width/2-m.e)/m.a,cy:(s.height/2-m.f)/m.d,scale:m.a}
  })
}
export function near(a,b,tolerance=.03){assert.ok(Number.isFinite(a)&&Math.abs(a-b)<=tolerance,`${a} differs from ${b} by more than ${tolerance}`)}
export function samePose(a,b,tolerance=.03){for(const k of ['cx','cy','scale'])near(a[k],b[k],tolerance)}
export async function drag(p,dx,dy,buttonName='left'){
  const b=await rect(p),x=b.x+b.width*.55,y=b.y+b.height*.55
  await p.mouse.move(x,y);await p.mouse.down({button:buttonName});await p.mouse.move(x+dx,y+dy,{steps:5});await p.mouse.up({button:buttonName});await idleFrame(p)
}
export async function shot(p,name){const dir=process.env.ORBIT_CANVAS_SCREENSHOTS;if(!dir)return
  await mkdir(dir,{recursive:true});await p.evaluate(()=>document.fonts.ready)
  for(const ext of ['png','jpg'])await p.screenshot({path:join(dir,name+'.'+ext),animations:'disabled',...(ext==='jpg'?{quality:82}:{})})
}
export async function enableViewFault(p,active){
  await p.evaluate(b=>{
    if(!window.qaInterceptView){
      window.qaInterceptView=true
      for(const method of ['put','add']){
        const native=IDBObjectStore.prototype[method]
        IDBObjectStore.prototype[method]=function(...args){
          if(window.qaRejectView&&this.name==='views'&&this.transaction.db.name==='orbit.canvas')
            throw new DOMException('Synthetic view quota','QuotaExceededError')
          return native.apply(this,args)
        }
      }
    }
    window.qaRejectView=b
  },active)
}
