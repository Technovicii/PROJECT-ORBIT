import assert from 'node:assert/strict'
import test from 'node:test'
import {htmlSource,jsonSource,escapeHtml,TRANSFER,readSource} from '../src/bookmarks/importExport/format.ts'
import {rasterHeader} from '../src/bookmarks/siteResources/images.ts'
import {networkTarget,requestOptions,checkStatus,checkLink} from '../src/bookmarks/siteResources/network.ts'

const html='<!DOCTYPE NETSCAPE-Bookmark-file-1><H1>虚构</H1><DL><p><DT><H3 ADD_DATE="1700000000">课程 &amp; 机械</H3><DL><p><DT><H3>空目录</H3><DL><p></DL><p><DT><A href="https://books.example.com/a?x=1&amp;y=2" ADD_DATE="1700000000" ICON_URI="https://never.example.com/p">A &lt; B &#x1F680;</A><SCRIPT>window.bad=true; <A href="https://no.example.com">x</A></SCRIPT><img src="https://never.example.com/p"></DL><p></DL><p>'
const envelope=(over={})=>JSON.stringify({format:'orbit.bookmarks',version:1,folders:[],bookmarks:[],...over})
test('Netscape Chrome/Firefox：嵌套与空目录、实体和时间；解析不采集图片、脚本或历史',()=>{
  for(const fixture of [html,html.replaceAll('<p>','').replaceAll('"',"'").replace('<H3 ADD_DATE','<H3 PERSONAL_TOOLBAR_FOLDER="true" ADD_DATE')]){
    const s=htmlSource(fixture);assert.equal(s.folders.length,2);assert.equal(s.folders[1].parent,s.folders[0].key);assert.deepEqual(s.links,[{folder:s.folders[0].key,url:'https://books.example.com/a?x=1&y=2',title:'A < B 🚀',note:'',tags:[],createdAt:1700000000000}]);assert.deepEqual(s.invalid,[])
  }
  assert.equal(escapeHtml('<>&"\''),'&lt;&gt;&amp;&quot;&#39;')
})
test('受限 HTML 拒绝损坏嵌套、过深/过长字段，限制 UTF-8 和文件大小',async()=>{
  for(const v of ['<p>这是普通网页</p>','<DL><DT><A HREF="x>','<DL>'.repeat(40)+'</DL>'.repeat(40)])assert.throws(()=>htmlSource(v))
  await assert.rejects(readSource(new Blob([new Uint8Array([0xff])])))
  await assert.rejects(readSource({size:TRANSFER.bytes+1}))
})
test('ORBIT JSON 只接收已知版本/字段，检查文件夹父引用、有环与超限',()=>{
  for(const s of [envelope({version:2}),envelope({hidden:'x'}),envelope({folders:[{key:'a',parent:'b',name:'A'}]}),envelope({folders:[{key:'a',parent:'a',name:'A'}]}),envelope({bookmarks:[{folder:null,url:'x',secret:1}]}),envelope({folders:[{key:'x',parent:null,name:'x'},{key:'x',parent:null,name:'y'}]})])assert.throws(()=>jsonSource(s))
  const invalid=jsonSource(envelope({bookmarks:[{folder:null,url:'x',title:'n',cover:{mime:'image/svg+xml',data:'bad'}}]}));assert.equal(invalid.invalid.length,1);assert.equal(invalid.links.length,0)
})
test('探测范围：仅无参数公共域名；保守排除 IP 变体、私网/本机名称、凭据、参数、片段、非默认端口',()=>{
  for(const u of ['http://127.1','http://2130706433','http://0x7f000001','http://0177.0.0.1','http://[::1]','http://[::ffff:127.0.0.1]','http://169.254.1.2','https://name.localhost','https://device.local','https://a.home.arpa','https://router','https://u:p@site.example.com','https://site.example.com/?key=xyz','https://site.example.com/#secret','https://site.example.com/a;session','https://site.example.com:8443/','file:///x'])assert.throws(()=>networkTarget(u),undefined,u)
  assert.equal(networkTarget('https://books.example.com/course').pathname,'/course')
  const options=requestOptions(new AbortController().signal,'HEAD');assert.equal(options.method,'HEAD');assert.equal(options.redirect,'manual');assert.equal(options.credentials,'omit');assert.equal(options.referrerPolicy,'no-referrer');assert.equal(options.mode,'cors')
})
test('检查区分 200/403/404/410/405；CORS、超时、重定向和不透明响应都是无法确认，取消不产生成功结果',async t=>{
  assert.equal(checkStatus(410),'missing')
  const original=globalThis.fetch
  t.after(()=>{globalThis.fetch=original})
  const a=new AbortController(),u='https://books.example.com/course'
  for(const [input,status] of [[200,'reachable'],[403,'restricted'],[404,'missing'],[405,'unknown'],['opaque','unknown'],['opaqueredirect','unknown'],['cors','unknown'],['redirect','unknown']]){
    globalThis.fetch=async(_url,opts)=>{assert.equal(opts.mode,'cors');if(input==='cors')throw TypeError('Blocked');return {status:typeof input==='number'?input:200,type:input==='opaque'||input==='opaqueredirect'?input:'basic',redirected:input==='redirect'}}
    assert.equal((await checkLink(u,a.signal)).status,status)
  }
  globalThis.fetch=async(_url,o)=>new Promise((_,reject)=>o.signal.addEventListener('abort',()=>reject(o.signal.reason)))
  const keep=setTimeout(()=>{},100);try{assert.match((await checkLink(u,a.signal,5)).reason,/超时/)}finally{clearTimeout(keep)}
  const b=new AbortController(),promise=checkLink(u,b.signal);b.abort();await assert.rejects(promise,{name:'AbortError'})
  // An older browser silently ignores targetAddressSpace: do not send even HEAD.
  const oldWindow=Object.getOwnPropertyDescriptor(globalThis,'window'),oldRequest=globalThis.Request
  let sent=0
  try {
    Object.defineProperty(globalThis,'window',{value:{location:{href:'https://fixture.example.com/'}},configurable:true})
    globalThis.Request=class { constructor(){} }
    globalThis.fetch=async()=>{sent++;return new Response(null,{status:200})}
    const protectedResult=await checkLink(u,a.signal);assert.equal(protectedResult.status,'unknown');assert.match(protectedResult.reason,/未发送请求/);assert.equal(sent,0)
  } finally {globalThis.Request=oldRequest;if(oldWindow)Object.defineProperty(globalThis,'window',oldWindow);else delete globalThis.window}

})
test('图片解码前拒绝脚本格式/虚假头/大尺寸；只允许静态图片',()=>{
  for(const a of [new TextEncoder().encode('<svg><script>no</script></svg>'),new Uint8Array(32)])assert.throws(()=>rasterHeader(a))
  const p=Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==','base64'))
  assert.equal(rasterHeader(p).width,1);p.set([0xff,0xff,0xff,0xff],16);assert.throws(()=>rasterHeader(p),/像素/)
})
