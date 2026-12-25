import assert from 'node:assert/strict'
import {button,surface,named,idleFrame} from './canvasBrowserHelpers.mjs'
import {node,point,dragScreen,editor} from './canvasElementHelpers.mjs'
export const graphNode=(p,id)=>node(p,id)
export const edgePath=(p,id)=>p.locator('path[data-canvas-edge-id="'+id+'"]').first()
export const edgesVisible=p=>p.locator('path[data-canvas-edge-id]')
export const anchor=(p,id,side)=>p.locator('[data-canvas-anchor="'+side+'"][data-canvas-node-id="'+id+'"]')
export const endpoint=(p,id,end)=>p.locator('[data-canvas-edge-endpoint="'+end+'"][data-canvas-edge-id="'+id+'"]')
export async function graphRows(p){
  return p.evaluate(async()=>{
    const req=q=>new Promise((r,j)=>{q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error)})
    const d=await req(indexedDB.open('orbit.canvas'))
    try{const names=['boards','views','nodes','assets','edges'],tx=d.transaction(names)
      const records=await Promise.all(names.map(n=>req(tx.objectStore(n).getAll())))
      return Object.fromEntries(names.map((n,i)=>[n,records[i].map(v=>n==='assets'?{...v,blob:v.blob?.size,preview:v.preview?.size}:v)]))
    }finally{d.close()}
  })
}
export const getNode=async(p,id)=>(await graphRows(p)).nodes.find(n=>n.id===id)
export const getEdge=async(p,id)=>(await graphRows(p)).edges.find(e=>e.id===id)
export const stableRecord=({revision,...rest})=>rest
export function normalizedGraph(s){return {nodes:s.nodes.map(stableRecord),edges:s.edges.map(stableRecord)}}
export async function waitGraph(p,n,e){
  const limit=Date.now()+15000
  let state
  do{
    state=await graphRows(p);if(state.nodes.length===n&&state.edges.length===e)break
    if(Date.now()>limit){
      const ui=await p.evaluate(()=>({tool:document.querySelector('.canvas-editor')?.getAttribute('data-tool'),status:document.querySelector('.canvas-save')?.innerText,notice:[...document.querySelectorAll('.canvas-message')].map(x=>x.innerText)}))
      assert.deepEqual([state.nodes.length,state.edges.length],[n,e],JSON.stringify({ui,edges:state.edges,nodes:state.nodes.map(n=>({id:n.id,kind:n.kind,text:n.text,x:n.x,y:n.y}))}))
    }
    await p.waitForTimeout(50)
  }while(true)
  await named(p).waitFor();return state
}
export async function center(locator){const r=await locator.boundingBox();assert.ok(r,'handle is rendered');return {x:r.x+r.width/2,y:r.y+r.height/2}}
export async function drawBetween(p,a,sideA,b,sideB,onPreview){
  const pos=async(id,side)=>{
    const v=await getNode(p,id),q={x:v.x+v.width/2,y:v.y+v.height/2}
    if(side==='left')q.x=v.x;if(side==='right')q.x=v.x+v.width
    if(side==='top')q.y=v.y;if(side==='bottom')q.y=v.y+v.height
    return await point(p,q.x,q.y)
  }
  await button(p,'连线工具').click();const start=await pos(a,sideA)
  await p.mouse.move(start.x,start.y);await idleFrame(p)
  const origin=await (async()=>await anchor(p,a,sideA).isVisible()?center(anchor(p,a,sideA)):start)()
  const dest=await pos(b,sideB)
  if(onPreview){
    await p.mouse.move(origin.x,origin.y);await p.mouse.down()
    try{await p.mouse.move(dest.x,dest.y,{steps:8});await idleFrame(p);await onPreview()}
    finally{await p.mouse.up();await idleFrame(p)}
  }else await dragScreen(p,origin,dest)
}
export async function selectEdge(p,id){
  const q=await edgePath(p,id).evaluate(el=>{
    const m=el.getScreenCTM(),s=el.getPointAtLength(el.getTotalLength()*.45),p=new DOMPoint(s.x,s.y).matrixTransform(m)
    return {x:p.x,y:p.y}
  })
  await p.mouse.click(q.x,q.y);await idleFrame(p)
}
export async function edgeLabel(p,id,label){
  await selectEdge(p,id);await button(p,'编辑连线标签').click()
  const input=p.getByRole('textbox',{name:'连线标签',exact:true});await input.fill(label)
  await button(p,'提交标签').click();await named(p).waitFor()
}
export async function mindMenu(p,id,action){
  await graphNode(p,id).focus()
  if(!['折叠分支','展开分支'].includes(action))await button(p,'更多操作').click();await button(p,action).click()
}
export async function mindText(p,text){
  await editor(p).waitFor();await editor(p).fill(text);await editor(p).press('Enter')
  await editor(p).waitFor({state:'hidden'});await named(p).waitFor()
  const found=(await graphRows(p)).nodes.find(n=>n.kind==='mind'&&(n.title===text||n.text===text));assert.ok(found,text)
  return found
}
export async function keyAddMind(p,id,key,text){await graphNode(p,id).focus();await p.keyboard.press(key);return mindText(p,text)}
export const graphSnapshot=async(p)=>normalizedGraph(await graphRows(p))
