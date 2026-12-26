/** Bookmarks V1 metadata only. Bitmaps are read separately for visible cards. */
export interface LinkCheck {
  status: 'reachable' | 'missing' | 'restricted' | 'unknown'; checkedAt: number; reason: string
}
export interface Bookmark {
  id: string; url: string; canonicalUrl: string; host: string; title: string; folderId: string | null
  tagIds: string[]; note: string; pinnedOrder: number | null; createdAt: number; updatedAt: number
  visitedAt: number | null; deletedAt: number | null; revision: string; iconId?: string; coverId?: string; iconSource?: 'custom'|'auto'; check?: LinkCheck
}
export interface Folder { id: string; name: string; parentId: string | null; order: number; revision: string }
export interface Tag { id: string; name: string; key: string; revision: string }
export interface BookmarkImage { id: string; ownerId: string; kind: 'icon' | 'cover'; blob: Blob }
export interface BookmarkPreferences { recordVisits: boolean; autoIcons: boolean; view: 'cards' | 'list'; quickCollapsed: boolean }
export interface BookmarkSnapshot {
  bookmarks: Bookmark[]; folders: Folder[]; tags: Tag[]; preferences: BookmarkPreferences; generation: number
}
export interface Draft {
  url: string; title?: string; folderId?: string | null; tags?: string[]; note?: string
  icon?: Blob | null; cover?: Blob | null
}
export interface Selection { id: string; revision: string }
export type BulkAction = { kind: 'trash' | 'restore' | 'purge' } | {kind:'move'; folderId: string | null} | {kind:'tag-add'|'tag-remove'; tags:string[]}
export interface CollectionFilter {
  query?: string; view?: 'all'|'unfiled'|'recent'|'trash'|'folder'|'tag'; folderId?:string|null
  tagId?:string; includeDescendants?: boolean; sort?:'added'|'modified'|'visited'|'name'
}
export const DEFAULT_PREFERENCES: BookmarkPreferences = {recordVisits:true,autoIcons:false,view:'cards',quickCollapsed:false}

export const LIMITS = { url:8192, title:500, note:10000, tag:100, folder:100, tagsPerBookmark:50, folderDepth:32, imageBytes:512*1024 } as const
export function entityId(): string {
  // randomUUID is not always exposed on a non-secure LAN origin.
  return typeof crypto.randomUUID === 'function' ? crypto.randomUUID() :
    Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8,'0')).join('')
}
export class DuplicateBookmarkError extends Error {
  existing: Bookmark
  constructor(existing:Bookmark) {
    super(existing.deletedAt === null ? '这个网址已经收藏。' : '这个网址已在回收站。')
    this.name='DuplicateBookmarkError'; this.existing=existing
  }
}
export function boundedText(value:unknown, maximum:number, label:string):string {
  if(typeof value !== 'string' || value.length > 2*maximum || [...value].length > maximum)
    throw new Error(label+'过长或格式不正确（最多 '+maximum+' 字）。')
  return value
}
export function nameKey(value:string):string { return value.normalize('NFKC').trim().toLowerCase() }
export function normalizeName(s:string, maximum:number=100):string {
  const n=boundedText(s,maximum,'名称').trim().normalize('NFC')
  if(!n || Array.from(n).some(c=>c.charCodeAt(0)<32)) throw new Error('请填写有效名称。')
  return n
}
export function normalizeUrl(input: string): { url:string; canonicalUrl:string; host:string } {
  boundedText(input,LIMITS.url,'网址')
  if(/[\\]/u.test(input) || Array.from(input).some(c=>c.charCodeAt(0)<32 || c.charCodeAt(0)===127))
    throw new Error('网址不能含控制字符或反斜杠。')
  const s = input.trim()
  const explicit = /^https?:\/\//iu.test(s)
  const candidate = explicit ? s : 'https://'+s
  if(!explicit && !/^(?:[\p{L}\p{N}-]+\.)+[\p{L}\p{N}-]+(?::\d+)?(?:[/?#]|$)/u.test(s))
    throw new Error('请输入 HTTP/HTTPS 网址，或明确的域名。')
  let parsed:URL
  try { parsed = new URL(candidate) } catch { throw new Error('网址格式无效，请检查域名和端口。') }
  const authority = candidate.slice(candidate.indexOf('//')+2).split(/[/?#]/u,1)[0]
  if(!authority || !parsed.hostname || authority.includes('@') || parsed.username || parsed.password)
    throw new Error('不接受含登录凭据或缺少主机的网址。')
  if(parsed.href.length > LIMITS.url) throw new Error('编码后的网址过长。')
  return {url:candidate,canonicalUrl:parsed.href,host:parsed.host}
}

export function descendants(folders:Folder[], root:string):Set<string> {
  const children=new Map<string,string[]>()
  for(const f of folders) {if(f.parentId===null) continue
    const ids=children.get(f.parentId) ?? []; ids.push(f.id); children.set(f.parentId,ids)
  }
  const seen=new Set<string>(),pending=[root]
  while(pending.length){const id=pending.pop()!; if(seen.has(id)) continue
    seen.add(id); for(const child of children.get(id)??[])pending.push(child)
  } return seen
}
const indexes=new WeakMap<BookmarkSnapshot, Map<string,string>>()
function searchIndex(s:BookmarkSnapshot) {
  let index=indexes.get(s)
  if(!index) { const tags=new Map(s.tags.map(t=>[t.id,t.name] as const))
    index=new Map(s.bookmarks.map(b=>[b.id,nameKey([b.title,b.host,b.url,b.canonicalUrl,b.note,...b.tagIds.map(id=>tags.get(id)??'')].join('\n'))]))
    indexes.set(s,index)
  } return index
}
const collator = new Intl.Collator('zh-CN',{numeric:true,sensitivity:'base'})
export function filterBookmarks(s:BookmarkSnapshot, f:CollectionFilter={}):Bookmark[] {
  const view=f.view??'all', terms=nameKey(f.query??'').split(/\s+/u).filter(Boolean)
  const index=terms.length ? searchIndex(s) : null
  const scope=view==='folder'&&f.folderId&&f.includeDescendants ? descendants(s.folders,f.folderId) : null
  return s.bookmarks.filter(b=>(view==='trash')===(b.deletedAt!==null)
    &&(view!=='unfiled'||b.folderId===null) && (view!=='recent'||b.visitedAt!==null)
    &&(view!=='folder'||(scope?b.folderId!==null&&scope.has(b.folderId):b.folderId===f.folderId))
    &&(view!=='tag'||(!!f.tagId&&b.tagIds.includes(f.tagId)))
    &&(!index||terms.every(t=>index.get(b.id)?.includes(t)))
  ).sort((a,b)=>{
    const sort=f.sort??(view==='recent'?'visited':'added')
    const c=sort==='name'?collator.compare(a.title,b.title):sort==='modified'?b.updatedAt-a.updatedAt:
      sort==='visited'?(b.visitedAt??0)-(a.visitedAt??0):b.createdAt-a.createdAt
    return c || (a.id<b.id?-1:a.id>b.id?1:0)
  })
}
