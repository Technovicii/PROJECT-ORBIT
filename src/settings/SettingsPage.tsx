import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Check, Copy, Cpu, Folder, HardDrive, Info, RefreshCw, type LucideIcon } from 'lucide-react'
import { formatBytes, usedPercent, type SystemInfo } from './systemInfo'
import { useSystemInfo } from './useSystemInfo'
import { StorageLocationPane } from './StorageLocationPane'
import './settings.css'

const unavailable = '暂不可用'
const modes = { web: '网页版', 'desktop-dev': '桌面开发版', 'desktop-release': '桌面发布版' }
const timeFormat = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
const percentFormat = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 })

function Card({ title, area, icon: Icon, action, children }: {
  title: string; area: 'device' | 'storage' | 'path'; icon: LucideIcon; action?: ReactNode; children: ReactNode
}) {
  return <section className={`sys-card sys-${area}`} aria-labelledby={`sys-title-${area}`}>
    <header className="sys-card-head"><span className="sys-glyph"><Icon aria-hidden="true" /></span><h4 id={`sys-title-${area}`}>{title}</h4>{action}</header>
    {children}
  </section>
}

function ValueRow({ label, field, children }: { label: string; field: string; children: ReactNode }) {
  return <div><dt>{label}</dt><dd data-system-field={field}>{children}</dd></div>
}

function DeviceCard({ info }: { info: SystemInfo }) {
  return <Card area="device" title="应用与设备" icon={Cpu}>
    <dl className="sys-facts">
      <ValueRow label="ORBIT 版本" field="appVersion">{info.appVersion ?? unavailable}</ValueRow>
      <ValueRow label="运行环境" field="runtime">{modes[info.runtime]}</ValueRow>
      {info.runtime !== 'web' && <>
        <ValueRow label="Windows 版本" field="osVersion">{info.osVersion ?? unavailable}</ValueRow>
        <ValueRow label={info.cpuArchKind === 'process' ? '程序架构' : '设备架构'} field="cpuArch">{info.cpuArchKind ? info.cpuArch ?? unavailable : unavailable}</ValueRow>
        <ValueRow label="物理内存总量" field="totalMemoryBytes">{formatBytes(info.totalMemoryBytes)}</ValueRow>
      </>}
    </dl>
  </Card>
}

function StorageCard({ info }: { info: SystemInfo }) {
  const volume = info.volume
  const ratio = usedPercent(volume)
  const percent = ratio !== null ? percentFormat.format(ratio) + '%' : null
  const mount = volume?.mountPoint
  const letter = mount?.match(/^([a-z]):[\\/]?$/i)?.[1]?.toUpperCase()
  return <Card area="storage" title="存储空间" icon={HardDrive}>
    <div className="sys-volume"><span>数据目录所在卷</span><strong data-system-field="mountPoint">{letter ? `${letter} 盘（${mount}）` : mount ?? unavailable}</strong></div>
    <p className="sys-kicker">当前用户可用</p>
    <div className="sys-capacity"><strong data-system-field="availableBytes">{formatBytes(volume?.availableBytes ?? null)}</strong>
      <span>共 <span data-system-field="totalBytes">{formatBytes(volume?.totalBytes ?? null)}</span></span>
    </div>
    {ratio !== null && <div className="sys-meter">
      <progress max={100} value={ratio} aria-label="卷容量中当前用户不可用的比例" aria-valuetext={percent ?? undefined} />
      <p>当前用户不可用的比例 <b>{percent}</b></p>
    </div>}
    <p className="sys-note">容量属于整个卷，不代表 ORBIT 占用量、浏览器存储配额或资料导入上限。</p>
  </Card>
}

function DirectoryCard({ path }: { path: string | null }) {
  // Parent keys this component by path. A late clipboard result never applies to a different path.
  const [feedback, setFeedback] = useState<'copied' | 'manual' | null>(null)
  const attempt = useRef(0)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => { attempt.current++; clearTimeout(timer.current) }, [])
  async function copy() {
    if (!path) return
    clearTimeout(timer.current)
    const current = ++attempt.current
    try {
      await navigator.clipboard.writeText(path)
      if (current !== attempt.current) return
      setFeedback('copied')
      timer.current = setTimeout(() => setFeedback(null), 2200)
    } catch {
      if (current === attempt.current) setFeedback('manual')
    }
  }
  const CopyIcon = feedback === 'copied' ? Check : Copy
  return <Card area="path" title="桌面应用默认数据目录" icon={Folder} action={
    <button className="sys-action" type="button" onClick={copy} disabled={!path} aria-label="复制路径">
      <CopyIcon aria-hidden="true" />复制路径
    </button>}>
    {path ? <textarea className="sys-path-value" aria-label="桌面应用默认数据目录路径" data-system-path=""
      rows={1} readOnly spellCheck={false} value={path} />
      : <p className="sys-unavailable">{unavailable}</p>}
    <p className="sys-note">当前资料仍由 WebView2 的 IndexedDB 管理，此路径不是资料原件列表。</p>
    <p className="sys-copy-status" role="status">{feedback === 'copied' ? '已复制路径' : feedback === 'manual' ? '未能复制。可手动选取上方路径后复制。' : ''}</p>
  </Card>
}

function LoadingCards() {
  return <div className="sys-skeleton" aria-hidden="true">
    {[0, 1].map(index => <div key={index}><i /><i /><i /></div>)}
  </div>
}

function SystemInfoPane() {
  const { data, loading, error, lastSuccessAt, refresh } = useSystemInfo()
  const desktop = data && data.runtime !== 'web'
  const partial = desktop && Object.keys(data.fieldErrors).length > 0
  const hasOld = !!error && data !== null
  return <>
    <div className="sys-head">
      <h3>系统信息</h3>
      <div className="sys-tools">
        {lastSuccessAt !== null && <span className="sys-updated">
          {hasOld ? '上次成功读取' : '最近刷新'} <time dateTime={new Date(lastSuccessAt).toISOString()}>{timeFormat.format(lastSuccessAt)}</time>
        </span>}
        <button type="button" className="sys-action sys-refresh" disabled={loading} onClick={refresh}
          aria-label={error ? '重试读取系统信息' : '刷新系统信息'}>
          <RefreshCw aria-hidden="true" />{loading ? '读取中' : error ? '重试' : '刷新'}
        </button>
      </div>
    </div>
    {error && <p className="sys-message" role="alert"><Info aria-hidden="true" />{error}{hasOld ? ' 当前显示上次成功读取的结果。' : ''}</p>}
    <span className="sys-sr" role="status">{loading ? '正在读取系统信息' : error ? '' : data ? '系统信息已刷新' : ''}</span>
    {loading && !data && <LoadingCards />}
    {data && <div className={`sys-grid ${desktop ? '' : 'sys-web'}`}>
      {desktop && <><StorageCard info={data} /><DirectoryCard key={data.appDataDir ?? ''} path={data.appDataDir} /></>}
      <DeviceCard info={data} />
      {!desktop && <p className="sys-web-note"><Info aria-hidden="true" />磁盘容量和应用目录仅在桌面版可用。</p>}
    </div>}
    {partial && <p className="sys-partial">部分信息暂不可用，可稍后刷新。</p>}
  </>
}

const tabLabels = ['系统信息', '存储与数据'] as const
export function SettingsPage() {
  const [tab, setTab] = useState(0)
  const tabs = useRef<(HTMLButtonElement | null)[]>([])
  return <section className="orbit-settings" data-module="settings" aria-labelledby="settings-title">
    <h2 id="settings-title">偏好设置</h2>
    <div className="settings-tabs" role="tablist" aria-label="设置类别">
      {tabLabels.map((label,i)=><button key={label} type="button" id={'settings-tab-'+i}
        role="tab" aria-selected={tab===i} aria-controls={'settings-panel-'+i} tabIndex={tab===i?0:-1}
        ref={el=>{tabs.current[i]=el}} onClick={()=>setTab(i)}
        onKeyDown={event=>{
          const k=event.key
          if (!['ArrowLeft','ArrowRight','Home','End'].includes(k)) return
          event.preventDefault()
          const next=k==='Home'?0:k==='End'?1:1-i
          setTab(next); tabs.current[next]?.focus()
        }}>{label}</button>)}
    </div>
    {tabLabels.map((label,i)=><div key={label} role="tabpanel" id={'settings-panel-'+i}
      aria-labelledby={'settings-tab-'+i} hidden={i!==tab} tabIndex={0}>
      {i===tab && (i===0?<SystemInfoPane/>:<StorageLocationPane/>)}
    </div>)}
  </section>
}
