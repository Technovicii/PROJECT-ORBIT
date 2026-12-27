import { useEffect, useState } from 'react'
import { raster, type Artwork } from './artwork'
import { makeDecoder } from './qrScanUtils'

export function useReadback(artwork:Artwork|null, value:string) {
  const [result,setResult]=useState<{artwork:Artwork;ok:boolean}|null>(null)
  useEffect(()=>{
    setResult(null)
    if(!artwork)return
    const ctl=new AbortController(),signal=ctl.signal
    const timer=window.setTimeout(async()=>{
      try{
        const c=await raster(artwork)
        let pixels:ImageData
        try{if(signal.aborted)return; pixels=c.getContext('2d')!.getImageData(0,0,c.width,c.height)}finally{c.width=c.height=1}
        const recovered=await makeDecoder(signal)(pixels)
        if(!signal.aborted)setResult({artwork,ok:recovered===value})
      }catch{if(!signal.aborted)setResult({artwork,ok:false})}
      finally{ctl.abort()}
    },250)
    return ()=>{clearTimeout(timer);ctl.abort()}
  },[artwork,value])
  return result?.artwork===artwork ? result.ok : null
}
