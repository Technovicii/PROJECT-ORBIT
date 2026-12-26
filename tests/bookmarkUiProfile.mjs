// Snapshot the whole local production distribution once, including MIME-correct Worker modules.
// A parallel, unrelated build must not pair a newer index.html with older allowlisted chunks.
import assert from 'node:assert/strict'
import { before, after } from 'node:test'
import { readFile, readdir } from 'node:fs/promises'
import { join, extname } from 'node:path'
import { chromium } from 'playwright-core'

export const origin='https://orbit-bookmarks-ui.test'
const assets=new Map(),mime={'.js':'text/javascript','.css':'text/css','.html':'text/html','.svg':'image/svg+xml','.woff2':'font/woff2'}
let browser
before(async()=>{
  const dir=process.env.ORBIT_BOOKMARKS_DIST||'dist'
  for(const name of ['index.html','orbit.svg',...(await readdir(join(dir,'assets'))).map(n=>'assets/'+n)]){
    const body=await readFile(join(dir,name));assets.set(name==='index.html'?'/':'/'+name,{body,contentType:mime[extname(name)]??'application/octet-stream'})
  }
  browser=await chromium.launch(process.env.ORBIT_TEST_BROWSER_PATH?{executablePath:process.env.ORBIT_TEST_BROWSER_PATH}:{channel:'msedge'})
})
after(async()=>{await browser?.close();assets.clear()})

export async function profile(t,width=1440){
  const context=await browser.newContext({offline:true,serviceWorkers:'block',viewport:{width,height:800}})
  const outside=[]
  await context.route('**/*',route=>{
    const r=route.request(),u=new URL(r.url()),a=r.method()==='GET'&&u.origin===origin&&!u.search?assets.get(u.pathname):null
    if(a)return route.fulfill(a)
    outside.push(r.method()+' '+u.origin+' '+r.resourceType());return route.abort()
  })
  const tab=async()=>{const p=await context.newPage();p.setDefaultTimeout(25000);return p}
  t.after(async()=>{await context.close();assert.deepEqual(outside,[],'No third-party requests')})
  return {context,tab,page:await tab()}
}
export async function fixturePage(p){const url=origin+'/qa/fixture';await p.route(url,r=>r.fulfill({contentType:'text/html',body:'<!doctype html><title>合成验收</title>'}));await p.goto(url)}
