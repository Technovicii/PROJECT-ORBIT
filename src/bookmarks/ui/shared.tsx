import { useEffect, useId, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { normalizeUrl, type Bookmark, type Folder, type Selection } from '../model'

export const PAGE_SIZE = 36
export function safeStoredUrl(url:string):boolean {try{return /^https?:\/\//iu.test(url)&&normalizeUrl(url).canonicalUrl===url}catch{return false}}
export const errorText = (error:unknown) => error instanceof Error ? error.message : '操作未完成，请重试。'
export const selectionOf = ({id,revision}:Bookmark):Selection => ({id,revision})
export function pathOf(id:string|null, folders:Folder[]):Folder[] {
  const byId=new Map(folders.map(f=>[f.id,f])), path:Folder[] = [], visited=new Set<string>()
  for(let folder = id ? byId.get(id) : undefined; folder&&!visited.has(folder.id); folder=folder.parentId?byId.get(folder.parentId):undefined) {
    visited.add(folder.id);path.unshift(folder)
  }
  return path
}
export function orderedFolders(folders:Folder[]):Array<{folder:Folder;depth:number}> {
  const groups = new Map<string|null,Folder[]>()
  for(const f of folders) {const group=groups.get(f.parentId)??[];group.push(f);groups.set(f.parentId,group)}
  for(const group of groups.values())group.sort((a,b)=>a.order-b.order||a.id.localeCompare(b.id))
  const rows:Array<{folder:Folder;depth:number}>=[], seen=new Set<string>()
  const walk=(id:string|null,depth:number)=>{for(const folder of groups.get(id)??[])if(!seen.has(folder.id)){seen.add(folder.id);rows.push({folder,depth});walk(folder.id,depth+1)}}
  walk(null,0);return rows
}
export function FolderOptions({folders,root='未分类',exclude}:{folders:Folder[];root?:string;exclude?:string}) {
  const excluded=new Set<string>()
  return <><option value="">{root}</option>{orderedFolders(folders).map(({folder,depth})=>{
    if(folder.id===exclude||folder.parentId&&excluded.has(folder.parentId)){excluded.add(folder.id);return null}
    return <option key={folder.id} value={folder.id}>{'　'.repeat(Math.min(depth,8))}{folder.name}</option>
  })}</>
}
export function Modal({title,onClose,children,className='',busy=false}:{title:string;onClose:()=>void;children:ReactNode;className?:string;busy?:boolean}) {
  const ref=useRef<HTMLDialogElement>(null), heading=useId()
  useEffect(()=>{
    const d=ref.current!,previous=document.activeElement instanceof HTMLElement?document.activeElement:null
    if(!d.open)d.showModal()
    d.querySelector<HTMLElement>('[data-initial-focus]')?.focus()
    return ()=>{d.close();if(previous?.isConnected&&!previous.closest('[inert]'))previous.focus({preventScroll:true})}
  },[])
  return <dialog ref={ref} className={'bm-dialog '+className} aria-labelledby={heading} onCancel={e=>{e.preventDefault();if(!busy)onClose()}}>
    <header><h2 id={heading}>{title}</h2><button type="button" aria-label={'关闭'+title} className="bm-icon" disabled={busy} onClick={onClose}><X/></button></header>
    {children}
  </dialog>
}
export function InitialIcon({host}:{host:string}) {
  const colors=['var(--blue)','var(--violet)','var(--accent-text)','var(--amber)','var(--rose)','var(--slate)']
  let hash=0;for(const c of host) hash=(hash*31+c.charCodeAt(0))|0
  return <span aria-hidden="true" className="bm-initial" style={{color:colors[Math.abs(hash)%colors.length]}}>{(host.replace(/^www\./,'')[0]||'●').toUpperCase()}</span>
}
