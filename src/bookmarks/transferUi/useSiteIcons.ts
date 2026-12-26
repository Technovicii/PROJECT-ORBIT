import {useEffect,useRef,useCallback} from 'react'
import type {Bookmark,BookmarkSnapshot} from '../model'
import {iconQueue,type IconQueue} from '../siteResources/icons'
export function useSiteIcons(snapshot:BookmarkSnapshot|null){
  const q=useRef<IconQueue|null>(null),enabled=snapshot?.preferences.autoIcons===true
  useEffect(()=>{if(!enabled)return;const a=iconQueue();q.current=a;return ()=>{a.stop();q.current=null}},[enabled])
  return useCallback((b:Bookmark)=>{if(enabled&&!b.iconId&&b.deletedAt===null)q.current?.enqueue(b.id,b.canonicalUrl,b.revision)},[enabled])
}
