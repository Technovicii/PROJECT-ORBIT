import type {Settings} from './model'
export default function Parameters({value:s,set,apply,disabled}:{value:Settings;set:(s:Settings)=>void;apply:()=>void;disabled:boolean}){
  const setK=<K extends keyof Settings>(k:K,v:Settings[K])=>set({...s,[k]:v})
  const dim=(key:'width'|'height'|'longest'|'targetKiB',label:string,max:number)=><label>{label}<input type="number" min={0} max={max} step={1}
    value={s[key]||''} placeholder="不限" onChange={e=>setK(key,Math.min(max,Math.max(0,Math.round(e.currentTarget.valueAsNumber||0))))}/></label>
  return <section className="lim-settings"><h3>公共输出参数</h3>
    <label>输出格式<select value={s.format} onChange={e=>setK('format',e.target.value as Settings['format'])}>
      <option value="image/jpeg">JPEG · 有损</option><option value="image/webp">WebP · 有损</option><option value="image/png">PNG · 无损编码</option></select></label>
    {s.format!=='image/png'?<label>质量（{s.quality}%）<input type="range" aria-label="有损质量" min={1} max={100} value={s.quality} onChange={e=>setK('quality',+e.target.value)}/></label>:
      <p>PNG 采用无损编码，没有有损质量参数；裁剪和缩放仍会改变图像。</p>}
    {s.format==='image/jpeg'&&<label>JPEG 透明区底色<input type="color" value={s.background} onChange={e=>setK('background',e.target.value)}/></label>}
    {dim('longest','最长边（像素）',8192)}
    <div className="lim-pair">{dim('width','输出宽（像素）',8192)}{dim('height','输出高（像素）',8192)}</div>
    <label className="lim-inline"><input type="checkbox" checked={s.locked} onChange={e=>setK('locked',e.target.checked)}/>锁定宽高比</label>
    <label className="lim-inline"><input type="checkbox" checked={s.upscale} onChange={e=>setK('upscale',e.target.checked)}/>允许放大</label>
    {dim('targetKiB','目标体积（KiB，可选）',131072)}
    <p>留空沿用裁剪尺寸；锁定比例时宽高作为边界。目标体积最多尝试 7 次，不自动降分辨率。导出仅保留像素，不复制定位等原件元数据。</p>
    <button disabled={disabled} onClick={apply}>应用参数到选中项</button><p>新加入的素材沿用这些参数。应用会清除选中项的旧结果，但保留各自裁剪。</p>
  </section>
}
