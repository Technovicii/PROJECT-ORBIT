import test from 'node:test'
import assert from 'node:assert/strict'
import { filterBookmarks, normalizeUrl, normalizeName, descendants, DEFAULT_PREFERENCES } from '../src/bookmarks/model.ts'

test('收藏 URL：明确域名补 HTTPS，标准化主机默认端口根路径；区别查询顺序、片段、路径大小写和末尾斜线',()=>{
  const url=x=>normalizeUrl(x).canonicalUrl
  assert.equal(url('HTTPS://Example.ORG:443'),'https://example.org/')
  assert.equal(url('example.org:443/'),url('https://example.org'))
  assert.equal(normalizeUrl('例子.测试/资料').host,new URL('https://例子.测试').host)
  assert.equal(normalizeUrl('EXAMPLE.ORG/Doc?Q=1#x').url,'https://EXAMPLE.ORG/Doc?Q=1#x')
  for(const [a,b] of [['http://e.test','https://e.test'],['e.test/A','e.test/a'],['e.test/a','e.test/a/'],
    ['e.test/?x=1&y=2','e.test/?y=2&x=1'],['e.test/#a','e.test/#b']]) assert.notEqual(url(a),url(b))
  for(const x of ['file:///tmp/a','javascript:alert(1)','data:text/plain,test','  ','search terms here',
    'https://good.test@other.test','https://@e.test/', 'https://u:p@e.test','https://good.test\\@bad.test','https:///test',
    'https://e.test\n/path','e.test:99999', 't'.repeat(8200)]) assert.throws(()=>url(x))
})
test('收藏多关键词按标题/域名/网址/备注/标签匹配，文件夹后代和回收站是独立范围，稳定次序',()=>{
  const folders=[{id:'a',parentId:null},{id:'b',parentId:'a'},{id:'c',parentId:'b'}]
  const base={title:'机械设计手册',url:'https://example.org/中文',host:'example.org',canonicalUrl:'https://example.org/%E4',
    tagIds:['t'],note:'快速查询 CAD',visitedAt:4,deletedAt:null,folderId:'b',createdAt:4,updatedAt:4}
  const s={folders,tags:[{id:'t',name:'课程设计'}],preferences:DEFAULT_PREFERENCES,bookmarks:[
    {...base,id:'b'}, {...base,id:'a',visitedAt:null,folderId:'c'}, {...base,id:'d',folderId:null,title:'比赛入口',note:'',tagIds:[]},
    {...base,id:'trash',deletedAt:1},
  ]}
  const ids=f=>filterBookmarks(s,f).map(b=>b.id)
  assert.deepEqual(ids({query:'例外'}),[])
  assert.deepEqual(ids({query:'设计 cAd EXAMPLE'}),['a','b'])
  assert.deepEqual(ids({view:'folder',folderId:'a'}),[])
  assert.deepEqual(ids({view:'folder',folderId:'a',includeDescendants:true}),['a','b'])
  assert.deepEqual(ids({view:'recent'}),['b','d'])
  assert.deepEqual(ids({view:'unfiled'}),['d'])
  assert.deepEqual(ids({view:'trash',query:'机械 课程'}),['trash'])
  assert.deepEqual([...descendants([...folders,{id:'a',parentId:'c'}],'a')].sort(),['a','b','c'])
  assert.throws(()=>normalizeName('  '));assert.equal(normalizeName('  机械  '),'机械')
})

test('相似候选仅剔除三个精确推广参数，签名、原编码、业务参数、片段和协议保持区别',async()=>{
  const {similarUrlKey:key}=await import('../src/bookmarks/model.ts')
  assert.equal(key('a.test/A?utm_source=x&business=1&utm_medium=y&utm_campaign=z#H'),key('a.test/A?business=1#H'))
  for(const [a,b] of [['a.test/a','a.test/A'],['http://a.test/a','https://a.test/a'],['a.test/?x=1','a.test/?x=2'],
    ['a.test/?x=a+b','a.test/?x=a%20b'],['a.test/Path#H','a.test/Path#h'],['a.test/?UTM_SOURCE=one','a.test/'],
    ['a.test/?signature=test&utm_source=abc','a.test/?signature=test&utm_source=def'],['a.test/?s%69g=z&utm_source=abc','a.test/?s%69g=z'],['a.test/?Key-Pair-Id=id&utm_medium=abc','a.test/?Key-Pair-Id=id'],['a.test/?utm_content=a','a.test/']])
    assert.notEqual(key(a),key(b))
})
