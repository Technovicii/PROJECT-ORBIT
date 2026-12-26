import { useEffect, useState } from 'react'
import { loadAsset, canvasErrorMessage } from './storage'

type Quality = 'preview' | 'original'
type State = { url: string | null; error: string | null }
type Listener = (state: State) => void
type Entry = { assetId: string; boardId: string; lifecycle: string | undefined; quality: Quality; state: State; listeners: Set<Listener>; loading: boolean }
const empty: State = {url:null,error:null}
const entries = new Map<string,Entry>()
const keyFor = (id: string, quality: Quality, boardId: string, lifecycle: string | undefined) => JSON.stringify([boardId,lifecycle,id,quality])
function publish(entry:Entry,state:State) {
  entry.state = state
  for (const listener of entry.listeners) listener(state)
}
function load(entry:Entry) {
  if (entry.loading || entry.state.url) return
  entry.loading=true
  publish(entry,empty)
  const key = keyFor(entry.assetId,entry.quality,entry.boardId,entry.lifecycle)
  void loadAsset(entry.assetId,entry.boardId,entry.lifecycle).then(asset => {
    if (entries.get(key) !== entry || !entry.listeners.size) return
    const blob = entry.quality === 'original' ? asset.blob : asset.preview
    if (!(blob instanceof Blob) || !blob.size) throw new Error('本地图片资源异常。')
    publish(entry,{url:URL.createObjectURL(blob),error:null})
  }).catch(e => {
    if(entries.get(key) === entry && entry.listeners.size) publish(entry,{url:null,error:canvasErrorMessage(e)})
  }).finally(() => { entry.loading=false })
}
function subscribe(assetId:string,quality:Quality,boardId:string,lifecycle:string|undefined,listener:Listener) {
  const key=keyFor(assetId,quality,boardId,lifecycle)
  let current=entries.get(key)
  if(!current){current={assetId,boardId,lifecycle,quality,state:empty,listeners:new Set(),loading:false};entries.set(key,current)}
  const entry=current
  entry.listeners.add(listener);listener(entry.state);load(entry)
  return () => {
    entry.listeners.delete(listener)
    if(entry.listeners.size || entries.get(key)!==entry)return
    if(entry.state.url)URL.revokeObjectURL(entry.state.url)
    entries.delete(key)
  }
}
/** One URL per live asset/quality across duplicates. No URL is created for a
 * late database response after the last consumer unmounts. */
export function useCanvasImage(assetId:string,quality:Quality,boardId:string,lifecycle:string|undefined) {
  const key=keyFor(assetId,quality,boardId,lifecycle)
  const [loaded,setLoaded]=useState<{key:string;state:State}>({key,state:empty})
  useEffect(() => subscribe(assetId,quality,boardId,lifecycle,state=>setLoaded({key,state})),[assetId,quality,boardId,lifecycle,key])
  return {
    ...(loaded.key===key ? loaded.state : empty),
    retry:()=>{const current=entries.get(key);if(current)load(current)},
  }
}
