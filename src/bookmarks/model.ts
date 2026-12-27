/** Bookmarks V1 metadata only. Bitmaps are read separately for visible cards. */
export interface LinkCheck {
  status: 'reachable' | 'missing' | 'restricted' | 'unknown'; checkedAt: number; reason: string
}
export interface Bookmark {
  id: string; url: string; canonicalUrl: string; host: string; title: string; folderId: string | null
  tagIds: string[]; manualOrder?: number; note: string; pinnedOrder: number | null; createdAt: number; updatedAt: number
  visitedAt: number | null; deletedAt: number | null; revision: string; selectedCover?:{id:string|null;owner:string}; iconId?: string; coverId?: string; iconSource?: 'custom'|'auto'; check?: LinkCheck
}
export interface Folder { id: string; name: string; parentId: string | null; order: number; revision: string }
export interface Tag { id: string; name: string; key: string; revision: string }
export interface BookmarkImage { id: string; ownerId: string; kind: 'icon' | 'cover'; blob: Blob }
export interface BookmarkPreferences { recordVisits: boolean; autoIcons: boolean; view: 'cards' | 'list' | 'navigation'; quickCollapsed: boolean; directoryCollapsed?: boolean }
export interface BookmarkSnapshot {
  bookmarks: Bookmark[]; folders: Folder[]; tags: Tag[]; preferences: BookmarkPreferences; generation: number
}
export interface Draft {
  url: string; title?: string; folderId?: string | null; tags?: string[]; note?: string
  icon?: Blob | null; cover?: Blob | null
}
export interface Selection { id: string; revision: string }
export type BulkAction = { kind: 'trash' | 'restore' | 'purge' }
  | {kind:'move'; folderId: string | null; folderRevision?:string}
  | {kind:'move-new'; name:string; parentId:string|null; parentRevision?:string}
  | {kind:'tag-add'|'tag-remove'; tags:string[]; expectedTags?:Selection[]}
  | {kind:'tag-edit';add:string[];remove:string[];expectedTags?:Selection[]}
export interface UndoEntry extends Selection {
  folder?:{id:string|null;order?:number}; tags?:{added:string[];removed:{id:string;index:number}[]}
  deleted?:{at:number|null};title?:string;note?:string;cover?:{previous?:Bookmark['selectedCover']}
}
export interface BulkUndo { entries:UndoEntry[];createdFolder?:Selection }
export interface BulkResult {items:Selection[];unfiled:number;changed:number;unchanged:number;undo?:BulkUndo;createdFolder?:Folder}

export interface CollectionFilter {
  query?: string; view?: 'all'|'unfiled'|'recent'|'trash'|'folder'|'tag'; folderId?:string|null
  tagId?:string; includeDescendants?: boolean; sort?:'added'|'modified'|'visited'|'name'|'manual'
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
let lastSearchRows=new Map<string,{revision:string;text:string}>()
function searchIndex(s:BookmarkSnapshot) {
  let index=indexes.get(s)
  if(!index) { const tags=new Map(s.tags.map(t=>[t.id,t.name] as const))
    const next=new Map<string,{revision:string;text:string}>()
    index=new Map()
    for(const b of s.bookmarks){const prev=lastSearchRows.get(b.id)
      // Repository bumps affected site revisions when labels are renamed or merged.
      const text=b.revision&&prev?.revision===b.revision?prev.text:nameKey([b.title,b.host,b.url,b.canonicalUrl,b.note,...b.tagIds.map(id=>tags.get(id)??'')].join('\n'))
      index.set(b.id,text);next.set(b.id,{revision:b.revision,text})
    }
    lastSearchRows=next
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
    const c=sort==='manual'?compareManual(a,b):sort==='name'?collator.compare(a.title,b.title):sort==='modified'?b.updatedAt-a.updatedAt:
      sort==='visited'?(b.visitedAt??0)-(a.visitedAt??0):b.createdAt-a.createdAt
    return c || (a.id<b.id?-1:a.id>b.id?1:0)
  })
}

// Unranked V1 entries follow explicitly ordered entries, newest first. Stable ID breaks time ties.
export function compareManual(a:Bookmark,b:Bookmark):number {
  return (a.manualOrder??Number.MAX_SAFE_INTEGER)-(b.manualOrder??Number.MAX_SAFE_INTEGER)
    || b.createdAt-a.createdAt || a.id.localeCompare(b.id)
}
// Never serialize all searchParams: doing so would normalize escaping/space handling of
// unrelated (possibly signed) parameters. Strip only three exact ASCII key names.
export function similarUrlKey(url:string):string {
  const {canonicalUrl}=normalizeUrl(url)
  const hashAt=canonicalUrl.indexOf('#'), fragment=hashAt<0?'':canonicalUrl.slice(hashAt)
  const base=hashAt<0?canonicalUrl:canonicalUrl.slice(0,hashAt), q=base.indexOf('?')
  if(q<0)return canonicalUrl
  const pairs=base.slice(q+1).split('&')
  const sensitive=/^(?:sig|sign|signature|expires|expiry|token|access_token|auth|authorization|key-pair-id|(?:x-amz|x-goog)-(?:signature|credential)|policy)$/i
  if(pairs.some(pair=>{const raw=pair.split('=',1)[0]
    try{return sensitive.test(decodeURIComponent(raw))}catch{return true}
  }))return canonicalUrl
  const kept=pairs.filter(pair=>!['utm_source','utm_medium','utm_campaign'].includes(pair.split('=',1)[0]))
  return base.slice(0,q)+(kept.length?'?'+kept.join('&'):'')+fragment
}

export function effectiveCoverId(b:Bookmark):string|undefined {return b.selectedCover ? b.selectedCover.id??undefined : b.coverId}
