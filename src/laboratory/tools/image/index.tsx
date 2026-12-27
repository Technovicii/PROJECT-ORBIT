import {useEffect,useMemo,useRef,useState} from 'react'
import {useToolValue} from '../../runtime'
import {exportMedia} from '../mediaShared/export'
import {uniqueOutputNames} from '../mediaShared/names'
import {defaults,IMAGE_LIMITS,outputName,type Settings} from './model'
import {Preview,Thumbnail} from './Preview'
import Parameters from './Parameters'
import {statusName,useQueue,type Row} from './useQueue'
import './image.css'
// Static executable preparation is part of the laboratory module contract.
// oxlint-disable-next-line react/only-export-components
export {prepareImageOffline as prepareOffline} from './runWorker'

const bytes=(v:number)=>v<1024?v+' B':v<1024**2?(v/1024).toFixed(1)+' KiB':(v/1024**2).toFixed(1)+' MiB'
export default function ImageWorkbench(){
  const q=useQueue(),rows=q.rows
  const [focus,setFocus]=useState(''),row=rows.find(r=>r.id===focus)||rows[0]
  const [settings,setSettings]=useState<Settings>({...defaults}),[template,setTemplate]=useState('{name}-处理')
  const [step,setStep]=useState('素材'),[notice,announce]=useState(''),[saving,setSaving]=useState(false)
  const exportJob=useRef<AbortController|null>(null),alive=useRef(true),pick=useRef<HTMLInputElement>(null)
  const [,markDirty]=useToolValue('image-pending',false,true)
  useEffect(()=>{markDirty(rows.some(r=>!r.saved))},[rows,markDirty])
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;exportJob.current?.abort()}},[])
  const names=useMemo(()=>uniqueOutputNames(rows.map((r,i)=>outputName(r.name,template,r.settings.format,i)),rows.map(r=>r.name)),[rows,template])
  const done=rows.filter(r=>r.output),selectable=rows.filter(r=>r.file),selected=selectable.filter(r=>r.selected).length
  const add=(files:File[])=>{if(exportJob.current)return;announce(q.add(files,settings))}
  async function save(which?:Row){
    if(exportJob.current)return
    const source=which?[which]:done,entries=source.map(r=>({name:names[rows.indexOf(r)],blob:r.output!.blob}))
    if(!entries.length)return
    const controller=new AbortController();exportJob.current=controller;setSaving(true);announce('')
    try{
      const result=await exportMedia({entries,sourceNames:rows.map(r=>r.name),forceZip:!which,zipName:'ORBIT-图片结果.zip',signal:controller.signal})
      if(!alive.current)return
      if(result!=='cancelled'){
        const saved=new Map(source.map(r=>[r.id,r.output]))
        q.change(xs=>xs.map(r=>saved.has(r.id)&&saved.get(r.id)===r.output?{...r,saved:true}:r))
      }
      announce(result==='cancelled'?'已取消导出。':result==='saved'?'文件已写入所选位置。':'已交给浏览器下载，请检查下载列表。')
    }catch(e){if(alive.current)announce(e instanceof Error?e.message:'导出失败，未标记为已保存。')}
    finally{exportJob.current=null;if(alive.current)setSaving(false)}
  }
  const safeRemove=(r:Row)=>{if(r.output&&!r.saved&&!window.confirm('移除这张图片及尚未导出的结果？'))return;q.stop(r.id,true)}
  return <div className="lim-workbench" data-step={step} onDragOver={e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault()}}
    onDrop={e=>{e.preventDefault();add(Array.from(e.dataTransfer.files))}}
    onPaste={e=>{const fs=Array.from(e.clipboardData.files);if(fs.length){e.preventDefault();add(fs)}}}>
    <header className="lim-intro"><div><b>本地图片工作台</b><p>原件只读，可拖放或粘贴静态 PNG、JPEG、WebP。不会上传或自动归档。</p></div>
      <label className="lim-picker">选择图片文件<input ref={pick} type="file" multiple accept="image/png,image/jpeg,image/webp" disabled={saving}
        onChange={e=>{add(Array.from(e.currentTarget.files||[]));e.currentTarget.value=''}}/></label></header>
    <p className="lim-limits">每批最多 {IMAGE_LIMITS.count} 张，单张 20 MiB、1600 万像素、最长边 8192；原件和成品各限 128 MiB。逐张处理；不能流式写出的下载最多 64 MiB。</p>
    <div className="lim-steps" aria-label="工作台步骤">{['素材','预览','设置'].map(s=><button key={s} aria-pressed={step===s} onClick={()=>setStep(s)}>{s}</button>)}</div>
    <div className="lim-columns">
      <section className="lim-assets" aria-label="素材队列"><h3>素材队列 <small>{rows.length} / 30</small></h3>
        {!!rows.length&&<label className="lim-inline"><input type="checkbox" checked={!!selectable.length&&selected===selectable.length}
          onChange={e=>q.change(xs=>xs.map(r=>({...r,selected:!!r.file&&e.target.checked})))}/>全选素材</label>}
        {!rows.length&&<div className="lim-drop" tabIndex={0}>将图片拖到这里，或在这里粘贴。<br/>可以混合多种格式。</div>}
        <ol>{rows.map((r,i)=><li key={r.id} data-image-state={r.status} data-current={row?.id===r.id}>
          <div className="lim-row-head"><input type="checkbox" aria-label={'选择第 '+(i+1)+' 张'} checked={r.selected} disabled={!r.file} onChange={e=>q.update(r.id,x=>({...x,selected:e.target.checked}))}/>
            <button className="lim-choose" aria-label={'查看第 '+(i+1)+' 张：'+r.name} onClick={()=>{setFocus(r.id);setStep('预览')}}>{r.info&&<Thumbnail blob={r.info.thumbnail}/>}<span>{r.name}</span></button></div>
          <small>{q.busy===r.id?(r.status==='checking'?'校验中…':'处理中…'):statusName[r.status]} · {bytes(r.originalBytes)}{r.info?' · '+r.info.width+' × '+r.info.height:''}</small>
          {r.info&&<small className="lim-item-settings">输出：{r.settings.format.slice(6).toUpperCase()}{r.settings.format!=='image/png'?' · 质量 '+r.settings.quality+'%':''}{r.settings.longest?' · 最长 '+r.settings.longest+' px':''}</small>}
          {r.error&&<p className="lim-error">{r.error}</p>}
          {r.output&&<p>{r.output.width} × {r.output.height} · {bytes(r.output.blob.size)} · {r.originalBytes>=r.output.blob.size?'节省 ':'增加 '}{bytes(Math.abs(r.originalBytes-r.output.blob.size))}</p>}
          <div className="lim-row-actions">{r.output&&<button disabled={saving} onClick={()=>void save(r)}>下载此结果</button>}
            {['queued','checking'].includes(r.status)&&<button onClick={()=>q.stop(r.id)}>取消此项</button>}
            <button disabled={saving} onClick={()=>safeRemove(r)}>移除</button></div>
        </li>)}</ol></section>
      <div className="lim-view">{row?.info&&row.crop?<><Preview key={row.id} row={row} edit={(crop,ratio)=>q.edit(row.id,{crop,...(ratio?{ratio}:{})})}/>
        {row.output&&!row.output.met&&<div className="lim-warning" role="status">目标未达到：实际 {bytes(row.output.blob.size)}，已尝试 {row.output.attempts} 次，分辨率未改变。是否降低分辨率？
          <button onClick={()=>{const longest=Math.max(1,Math.floor(Math.max(row.output!.width,row.output!.height)*.75));q.edit(row.id,{settings:{...row.settings,longest}});announce('已为当前图片降低最长边，请重新处理。')}}>将当前最长边降至 75%</button></div>}</>:
        <div className="lim-placeholder"><h3>图片预览</h3><p>{row?.error||'素材校验完成后，可在这里逐张裁剪并查看导出效果。'}</p></div>}</div>
      <aside className="lim-controls"><Parameters value={settings} set={setSettings} disabled={!selected||!!q.busy||saving} apply={()=>{q.apply(settings);announce('已应用公共参数，独立裁剪已保留。')}}/>
        <label>文件名模板<input maxLength={100} value={template} onChange={e=>setTemplate(e.target.value)}/></label>
        <p>{'{name}'} 原件名称，{'{n}'} 队列序号。同名自动编号。</p><p>样例：<strong>{row?names[rows.indexOf(row)]:outputName('作品.png',template,settings.format,0)}</strong></p></aside>
    </div>
    <footer className="lim-footer"><b>选中 {selected} · 待处理 {rows.filter(r=>['checking','queued'].includes(r.status)).length} · 已完成 {done.length}</b>
      <div><button disabled={saving||!rows.some(r=>r.selected&&r.file&&['ready','cancelled'].includes(r.status))} onClick={()=>q.start()}>处理选中</button>
        {q.busy&&<button onClick={()=>q.stop()}>取消本批</button>}
        {rows.some(r=>r.status==='failed'&&r.file)&&<button disabled={saving} onClick={()=>q.start(true)}>重试失败项</button>}
        <button disabled={!done.length||saving} onClick={()=>void save()}>打包成功项 ZIP</button>{saving&&<button onClick={()=>exportJob.current?.abort()}>取消导出</button>}</div></footer>
    <p className="lim-notice" role="status" aria-live="polite">{notice}</p>
  </div>
}
