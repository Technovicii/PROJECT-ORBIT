import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Folder, HardDrive, Info, type LucideIcon } from 'lucide-react'
import { formatBytes, usedPercent, type VolumeInfo } from './systemInfo'
import {
  applyStorage, cancelStoragePreview, directoryLayout, openStorage, previewStorage, readStorageStatus,
  storageDesktop, StorageFailure, storageMessage, verifyStorage,
  type PreviewSource, type StoragePreview, type StorageStatus,
} from './storageLocation'

const notice = '本次只准备文件夹。现有资料仍保存在原位置，新增资料暂时也不会写入这里。'
const states = { unset:'未设置', ready:'已就绪', unavailable:'不可用', unverified:'无法验证' }
const when = new Intl.DateTimeFormat('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false})
const percent = new Intl.NumberFormat('zh-CN',{maximumFractionDigits:1})
type Operation = 'read'|'preview'|'apply'|'verify'|'open'
const operations = {read:'正在读取',preview:'正在准备预览',apply:'正在保存',verify:'正在检测',open:'正在打开'}
type Pending = {v:StoragePreview; source:PreviewSource}

function Heading({icon:Icon,children}:{icon:LucideIcon;children:ReactNode}) {
  return <header className="sys-card-head"><span className="sys-glyph"><Icon aria-hidden="true"/></span><h4>{children}</h4></header>
}
function VolumeView({volume}:{volume:VolumeInfo|null}) {
  const ratio=usedPercent(volume)
  return <div data-storage-volume="">
    <div className="sys-volume"><span>目标卷</span><strong>{volume?.mountPoint ?? '暂不可用'}</strong></div>
    <p className="sys-kicker">当前用户可用</p>
    <div className="sys-capacity"><strong data-storage-capacity="available">{formatBytes(volume?.availableBytes ?? null)}</strong>
      <span>共 <span data-storage-capacity="total">{formatBytes(volume?.totalBytes ?? null)}</span></span></div>
    {ratio!==null && <div className="sys-meter"><progress max={100} value={ratio} aria-label="当前用户不可用的卷容量比例"/>
      <p>已用或当前用户不可用 <b>{percent.format(ratio)}%</b></p></div>}
    <p className="sys-note">整卷容量，不是 ORBIT 占用量或浏览器配额。</p>
  </div>
}
function LayoutDetails() {
  return <details className="storage-details"><summary>目录结构（7 项）</summary>
    <dl className="storage-tree">
      {directoryLayout.map(([name,purpose])=><div key={name}><dt>{name}/</dt><dd>{purpose}</dd></div>)}
    </dl><p className="sys-note">backups 只是预留目录。保存在同一块磁盘的备份不能防范整盘损坏。</p>
  </details>
}
function ConfiguredPath({path,disabled}:{path:string;disabled:boolean}) {
  const value=useRef<HTMLTextAreaElement>(null), serial=useRef(0), timer=useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [feedback,setFeedback]=useState('')
  useEffect(()=>()=>{++serial.current;clearTimeout(timer.current)},[])
  async function copy() {
    const n=++serial.current
    clearTimeout(timer.current)
    try {
      await navigator.clipboard.writeText(path)
      if (serial.current===n) {
        setFeedback('已复制路径');timer.current=setTimeout(()=>setFeedback(''),2200)
      }
    } catch {
      if (serial.current===n) {
        value.current?.focus();value.current?.select()
        setFeedback('未能复制。可手动选取上方路径后复制。')
      }
    }
  }
  return <>
    <textarea ref={value} className="sys-path-value" rows={1} readOnly spellCheck={false}
      aria-label="已配置的数据目录路径" data-storage-path="" value={path}/>
    <div className="storage-copy"><button type="button" className="sys-action" disabled={disabled} onClick={()=>void copy()}>复制路径</button>
      <span className="sys-copy-status" role="status">{feedback}</span></div>
  </>
}
function ConfirmLocation({pending,saving,onCancel,onApply}:{pending:Pending;saving:boolean;onCancel:()=>void;onApply:()=>void}) {
  const dialog=useRef<HTMLDialogElement>(null), cancel=useRef<HTMLButtonElement>(null)
  useLayoutEffect(()=>{
    const el=dialog.current
    if (!el) return
    el.showModal(); cancel.current?.focus({preventScroll:true})
    return ()=>{if(el.open)el.close()}
  },[])
  const {v,source}=pending
  const title=source==='previous'?'恢复上次有效配置':source==='default' && v.currentPath?'恢复默认位置':'确认数据目录'
  const confirm=source==='previous'?'确认恢复配置':v.reusable?'使用已有目录':'确认并创建'
  return <dialog ref={dialog} className="storage-confirm" data-storage-dialog="" aria-labelledby="storage-confirm-title"
    aria-describedby="storage-confirm-note" onCancel={e=>{e.preventDefault();if(!saving)onCancel()}}>
    <p className="storage-eyebrow">{saving?'处理中':'待确认'} · {v.mode==='default'?'默认位置':'自定义位置'}</p>
    <h3 id="storage-confirm-title">{title}</h3>
    <p className="sys-note" id="storage-confirm-note">{notice} 旧目录及其中的文件会保留。</p>
    <dl className="storage-compare">
      <div><dt>当前路径</dt><dd>{v.currentPath ?? '尚无可显示的已配置路径'}</dd></div>
      <div><dt>目标路径</dt><dd><textarea className="sys-path-value" data-storage-target="" aria-label="待确认目标路径" rows={1} readOnly spellCheck={false} value={v.path}/></dd></div>
    </dl>
    <VolumeView volume={v.volume}/>
    <LayoutDetails/>
    <p className="sys-note">{v.reusable?'识别到 ORBIT 目录。确认后将重新验证归属、结构及可写性。':'确认后将验证权限并准备目录结构。'}</p>
    <div className="storage-dialog-actions"><button type="button" className="sys-action" ref={cancel} disabled={saving} onClick={onCancel}>取消</button>
      <button type="button" className="sys-action storage-primary" disabled={saving} onClick={onApply}>{saving?'正在保存…':confirm}</button></div>
    <span role="status" className="sys-sr">{saving?'正在保存数据目录；尚未完成。':''}</span>
  </dialog>
}

function DesktopStorage() {
  const [snapshot,setSnapshot]=useState<StorageStatus|null>(null)
  const [pending,setPending]=useState<Pending|null>(null)
  const [busy,setBusy]=useState<Operation|null>('read')
  const [error,setError]=useState<string|null>(null), [stale,setStale]=useState(false)
  const [message,setMessage]=useState('')
  const section=useRef<HTMLDivElement>(null), opener=useRef<HTMLElement|null>(null), restoreFocus=useRef(false)
  const session=useRef(0), lock=useRef(false)
  // A pending capability belongs to this visit until an explicit Apply takes
  // it. Ref ownership avoids a render-window race between Apply and Esc.
  const ownedPreview=useRef<string|null>(null)
  // Mount and tab visits own their own generation. A late operation cannot open
  // a dialog, publish an old path or steal focus after the user navigated away.
  useEffect(()=>{
    const id=++session.current
    lock.current=true
    void Promise.resolve().then(async()=>{
      if(session.current!==id) return
      try {
        const next=await readStorageStatus()
        if(session.current===id) setSnapshot(next)
      } catch(e) { if(session.current===id) setError(e instanceof StorageFailure ? e.message : storageMessage(null)) }
      finally { if(session.current===id) {lock.current=false;setBusy(null)} }
    })
    return ()=>{
      session.current=id+1;lock.current=false
      const token=ownedPreview.current
      ownedPreview.current=null
      if(token) void cancelStoragePreview(token)
    }
  },[])
  useLayoutEffect(()=>{
    if(pending || !restoreFocus.current) return
    restoreFocus.current=false
    const el=opener.current
    if(el && el.isConnected && !el.matches(':disabled') && el.getClientRects().length) el.focus({preventScroll:true})
    else section.current?.querySelector<HTMLElement>('button:not([disabled]), summary')?.focus({preventScroll:true})
    opener.current=null
  },[pending])
  async function run(op:Operation,body:(live:()=>boolean)=>Promise<void>) {
    if(lock.current) return
    const id=session.current
    const live=()=>id===session.current
    lock.current=true; setBusy(op);setError(null);setMessage('')
    try { await body(live) }
    catch(e) {
      if(live()) {
        setError(e instanceof StorageFailure?e.message:storageMessage(null))
        if(op!=='preview') setStale(true)
        if(op==='apply') {restoreFocus.current=true;setPending(null)} // A token cannot be retried.
      }
    } finally { if(live()) {lock.current=false;setBusy(null)} }
  }
  function read() {
    void run('read',async live=>{
      const next=await readStorageStatus()
      if(live()){setSnapshot(next);setStale(false)}
    })
  }
  function preview(source:PreviewSource,trigger:HTMLElement) {
    if(lock.current||pending||ownedPreview.current) return
    opener.current=trigger
    void run('preview',async live=>{
      const next=await previewStorage(source)
      if(next) {
        if(live()) { ownedPreview.current=next.token;setPending({source,v:next}) }
        else void cancelStoragePreview(next.token) // Selection returned after leaving the pane.
      }
    })
  }
  function cancel() {
    if(lock.current || !pending || ownedPreview.current!==pending.v.token) return
    const token=ownedPreview.current
    ownedPreview.current=null
    restoreFocus.current=true;setPending(null)
    void cancelStoragePreview(token)
  }
  function apply() {
    if(lock.current || !pending || ownedPreview.current!==pending.v.token) return
    const token=ownedPreview.current
    ownedPreview.current=null // Native Apply takes this token; never revoke an in-flight save.
    void run('apply',async live=>{
      const next=await applyStorage(token)
      if(live()) {
        restoreFocus.current=true;setSnapshot(next);setStale(false);setPending(null)
        if(next.state==='ready') setMessage('已保存数据目录。')
      }
    })
  }
  function verify() {
    void run('verify',async live=>{
      const next=await verifyStorage()
      if(live()){setSnapshot(next);setStale(false);if(next.writeVerified) setMessage('写入检测已通过。')}
    })
  }
  function open() {
    void run('open',async live=>{await openStorage();if(live())setMessage('已请求文件管理器打开当前目录。')})
  }
  const blocked=busy!==null, ready=snapshot?.state==='ready' && !stale
  const unset=snapshot?.state==='unset', hasPath=!!snapshot?.path
  const state=busy && busy!=='read'?'processing':pending?'pending':busy?'loading':stale||!snapshot?'unverified':snapshot.state
  const label=busy?operations[busy]:pending?'待确认':stale||!snapshot?'无法验证':states[snapshot.state]
  return <div ref={section} className="storage-content" data-storage-state={state}>
    <div className="sys-head"><h3>本地存储位置</h3>
      <div className="sys-tools"><span className="storage-status" role="status">{label}</span>
        {snapshot && <span className="sys-updated">{stale?'上次检测':'最近检测'} <time dateTime={new Date(snapshot.checkedAt).toISOString()}>{when.format(snapshot.checkedAt)}</time></span>}
      </div></div>
    {error && <p className="sys-message" role="alert"><Info aria-hidden="true"/><span>{error}{stale && snapshot?' 下方保留上次结果，当前状态尚未确认。':''}</span></p>}
    {snapshot?.errorCode && !error && <p className="sys-message" role="alert"><Info aria-hidden="true"/><span>{storageMessage(snapshot.errorCode)}</span></p>}
    {!snapshot && (blocked?<p role="status" className="sys-note">正在读取配置，不会创建目录。</p>:
      <button type="button" className="sys-action" onClick={read}>重试</button>)}
    {snapshot && <div className="storage-grid">
      <section className="sys-card">
        <Heading icon={Folder}>已配置的数据目录</Heading>
        {hasPath ? <ConfiguredPath key={snapshot.path} path={snapshot.path!} disabled={blocked}/> :
          <p className="storage-empty">{unset?'尚未设置数据目录':'当前路径暂不可用'}</p>}
        {unset && <div className="storage-suggestion"><span>默认建议路径</span><p>{snapshot.defaultPath ?? '暂不可用'}</p></div>}
        <p className="sys-note">{notice}</p>
        <div className="storage-actions">
          {ready && <button type="button" className="sys-action storage-primary" disabled={blocked} onClick={open}>打开文件夹</button>}
          {unset && <button type="button" className="sys-action storage-primary" disabled={blocked || !snapshot.defaultPath}
            onClick={e=>preview('default',e.currentTarget)}>使用默认位置</button>}
          <button type="button" className="sys-action" disabled={blocked} onClick={e=>preview('custom',e.currentTarget)}>
            {unset?'选择文件夹':ready?'更改位置':'重新选择'}</button>
          {(!ready && !unset || stale) && <button type="button" className="sys-action" disabled={blocked} onClick={read}>重试</button>}
          {ready && <button type="button" className="sys-action" disabled={blocked} onClick={verify} aria-describedby="storage-verify-note">重新检测</button>}
        </div>
        {snapshot.state==='ready' && <p className="sys-note" id="storage-verify-note">{snapshot.writeVerified?'上次操作已验证可写。':'已读取目录状态，未验证当前可写性。'} 「重新检测」将创建、读回并清理一个临时测试文件。</p>}
        {(!unset || snapshot.canRestorePrevious) && <details className="storage-details"><summary>更多操作</summary><div className="storage-actions">
          <button type="button" className="sys-action" disabled={blocked || !snapshot.defaultPath} onClick={e=>preview('default',e.currentTarget)}>恢复默认位置</button>
          {snapshot.canRestorePrevious && <button type="button" className="sys-action" disabled={blocked} onClick={e=>preview('previous',e.currentTarget)}>恢复上次有效配置</button>}
        </div></details>}
        <LayoutDetails/>
      </section>
      <section className="sys-card"><Heading icon={HardDrive}>目标盘容量</Heading>
        {snapshot.volume ? <VolumeView volume={snapshot.volume}/> :
          <p className="sys-note">{unset?'选择位置后将显示目标卷的可用空间。':'当前无法确认目标卷容量。'}</p>}
      </section>
    </div>}
    <p className="storage-feedback" role="status">{message}</p>
    {pending && <ConfirmLocation pending={pending} saving={busy==='apply'}
      onCancel={cancel} onApply={apply}/>}
  </div>
}
export function StorageLocationPane() {
  return storageDesktop() ? <DesktopStorage/> : <div className="storage-content" data-storage-state="web">
    <div className="sys-head"><h3>本地存储位置</h3></div>
    <p className="sys-web-note"><Info aria-hidden="true"/>请在桌面版管理本地数据目录。</p>
  </div>
}
