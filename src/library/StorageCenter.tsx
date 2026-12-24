import { useEffect, useRef, useState } from 'react'
import { ArrowDownWideNarrow, ArrowLeft, Copy, HardDrive, RefreshCw, Trash2 } from 'lucide-react'
import type { useQuota } from './useQuota'
import { libraryService, storageMessage, type LibraryEntry } from './libraryService'
import { formatStorageBytes as size, type summarizeStorage } from './storageStats'

export type StorageView = 'files' | 'storage' | 'trash'
export type StorageStats = ReturnType<typeof summarizeStorage>
type Props = {
  stats: StorageStats
  quota: ReturnType<typeof useQuota>
  onBack: () => void
  onTrash: () => void
  onFile: (id: string) => void
  move: (entry: LibraryEntry) => Promise<void>
  sectionName: (id: string | null) => string
  focus: 'largest' | undefined
}

function Metric({label, value, note}: {label: string; value: string; note: string}) {
  return <div className="storage-metric"><dt>{label}</dt><dd>{value}</dd><small>{note}</small></div>
}

export function StorageCenter({ stats: s, quota, onBack, onTrash, onFile, move, sectionName, focus }: Props) {
  const [ascending, setAscending] = useState(false)
  const [limit, setLimit] = useState(12)
  const [duplicates, setDuplicates] = useState(false)
  const [scanning, setScanning] = useState(false)
  const [scanStatus, setScanStatus] = useState('')
  const controller = useRef<AbortController | null>(null)
  const largeTitle = useRef<HTMLHeadingElement>(null)
  const dupTitle = useRef<HTMLHeadingElement>(null)
  const ordered = ascending ? [...s.largest].reverse() : s.largest
  const { sample, loading, refresh } = quota

  useEffect(() => {
    if (focus === 'largest') { largeTitle.current?.focus(); largeTitle.current?.scrollIntoView({block:'nearest'}) }
  }, [focus])
  useEffect(() => {
    if (duplicates) { dupTitle.current?.focus(); dupTitle.current?.scrollIntoView({block:'nearest'}) }
  }, [duplicates])
  useEffect(() => () => { controller.current?.abort(); controller.current = null }, [])

  async function scan() {
    if (controller.current) return
    const job = new AbortController()
    controller.current = job
    setScanning(true)
    setScanStatus('开始核对旧资料…')
    try {
      const result = await libraryService.scanLegacy({signal: job.signal, onProgress: (phase, n, total) => {
        if (controller.current === job) setScanStatus(`${phase}（${n} / ${total}）`)
      }})
      if (controller.current === job) setScanStatus(`已核对 ${result.scanned} 份；仍有 ${result.remaining} 份未完成。`)
    } catch (e) {
      if (controller.current === job) setScanStatus(job.signal.aborted ? '已取消扫描，已完成的记录保留。' : storageMessage(e))
    } finally {
      if (controller.current === job) { controller.current = null; setScanning(false) }
    }
  }

  return <section className="storage-view" aria-labelledby="storage-heading">
    <header className="storage-header"><div><span className="storage-kicker">个人资料库 / 管理工具</span>
      <h2 id="storage-heading" tabIndex={-1}>存储管理</h2></div>
      <button className="library-action" onClick={onBack}><ArrowLeft aria-hidden="true"/>返回资料列表</button>
    </header>
    <article className="storage-card">
      <h3><HardDrive aria-hidden="true"/>文件内容占用</h3>
      <p className="library-note">全库统计，不随搜索或板块改变。不含索引、临时区和数据库开销。</p>
      {!s.activeCount && !s.trashCount && <p>资料库为空。导入文件后，这里会显示容量和节省量。</p>}
      <dl className="storage-metrics">
        <Metric label="资料库总载荷" value={size(s.totalStoredBytes)} note="在库与回收站合计"/>
        <Metric label="在库原始大小" value={size(s.activeOriginalBytes)} note={`${s.activeCount} 份在库文件`}/>
        <Metric label="在库载荷" value={size(s.activeStoredBytes)} note="实际记录的文件内容"/>
        <Metric label="压缩节省" value={size(s.savedBytes)} note={`加权节省率：${s.savedPercent === null ? '—' : s.savedPercent.toFixed(1) + '%'}`}/>
        <Metric label="回收站占用" value={size(s.trashStoredBytes)} note={`${s.trashCount} 份，仍占空间`}/>
      </dl>
      {s.unverifiedCount > 0 && <p className="storage-caution">部分数据待核实：{s.unverifiedCount} 份。其字节数不计入载荷及节省率。</p>}
      {s.activeCount > 0 && s.savedBytes === 0 && !s.unverifiedCount && <p className="library-note">当前在库文件未产生压缩节省。</p>}
      {s.estimatedCount > 0 && <p className="library-note">{s.estimatedCount} 份旧版原件按未压缩大小估算。</p>}
      <h4>在库类型分布</h4>
      {s.activeStoredBytes > 0 ? <>
        <div className="storage-bar" aria-hidden="true">{s.types.filter(item => item.bytes > 0).map(({label, bytes}, i) =>
          <span className={'tone-' + i % 6} key={label} style={{width: (100 * bytes / s.activeStoredBytes) + '%'}}/>)}</div>
        <ul className="storage-legend">{s.types.filter(item => item.bytes > 0).map(({label, bytes}, i) => <li key={label}>
          <i aria-hidden="true" className={'tone-' + i % 6}/>{label} <b>{size(bytes)}</b></li>)}</ul>
      </> : <p className="library-note">暂无可统计的在库载荷。</p>}
    </article>
    <article className="storage-card" aria-labelledby="quota-heading">
      <div className="storage-card-heading"><h3 id="quota-heading">站点配额估算</h3>
        <button className="library-action" onClick={refresh}><RefreshCw aria-hidden="true"/>刷新估算</button></div>
      <div role="status" aria-live="polite">
      {sample ? <>
        <dl className="storage-metrics compact">
          <Metric label="站点已用" value={size(sample.usage)} note={`占配额 ${sample.percent.toFixed(1)}%`}/>
          <Metric label="站点配额" value={size(sample.quota)} note="浏览器估算"/>
          <Metric label="剩余配额" value={size(sample.remaining)} note={`采样于 ${new Date(sample.sampledAt).toLocaleTimeString('zh-CN')}`}/>
        </dl>
        <progress aria-label="站点配额占用" max={100} value={Math.min(100, sample.percent)} />
        {sample.level !== 'normal' && <p className="storage-caution">{sample.level === 'critical' ? '配额严重紧张' : '配额偏紧'}：请先备份，再查看大文件或回收站。不会自动删除资料。</p>}
      </> : <p>{loading ? '正在估算站点配额…' : '站点配额暂不可用，可刷新重试。文件统计不受影响。'}</p>}
      </div>
      <p className="library-note">当前浏览器对本站的估算，包含其他站点内数据。实际写入还受磁盘剩余空间影响。</p>
    </article>
    <article className="storage-card">
      <div className="storage-card-heading"><h3 ref={largeTitle} tabIndex={-1}>大文件</h3>
        <button className="library-action" onClick={() => setAscending(v => !v)}><ArrowDownWideNarrow aria-hidden="true"/>占用{ascending ? '从小到大' : '从大到小'}</button></div>
      <p className="library-note">按在库载荷排序，打开资料可核对详情。</p>
      {ordered.length ? <ul className="storage-items" aria-label="大文件列表">{ordered.slice(0, limit).map(({entry, storedBytes, savedBytes}) => <li key={entry.id}>
        <div className="storage-item-main"><button className="storage-file-link" onClick={() => onFile(entry.id)}><bdi title={entry.displayName}>{entry.displayName}</bdi></button>
        <small>{sectionName(entry.sectionId)} · 原始 {size(entry.size)} · 节省 {size(savedBytes)}</small></div><b>{size(storedBytes)}</b></li>)}</ul>
        : <p className="library-note">没有可显示的文件。</p>}
      {limit < ordered.length && <button className="library-action" onClick={() => setLimit(n => n + 20)}>显示更多大文件</button>}
    </article>
    <article className="storage-card"><h3>整理工具</h3>
      <p className="library-note">先查看，再决定是否清理。已存在的副本不会自动合并。</p>
      <div className="library-inline-actions"><button className="library-action" onClick={() => setDuplicates(v=>!v)} aria-expanded={duplicates}>
        <Copy aria-hidden="true"/>{duplicates ? '收起重复项' : '查看重复项'}（{s.duplicateGroups.length} 组）</button>
      <button className="library-action" onClick={onTrash}><Trash2 aria-hidden="true"/>查看回收站</button></div>
      {duplicates && <section className="storage-duplicates" aria-labelledby="dup-heading">
        <h4 ref={dupTitle} id="dup-heading" tabIndex={-1}>已有重复文件</h4>
        <p className="library-note">根据已知内容指纹分组，每份记录保留自己的名称、分类和标签。只会移动你选中的资料。</p>
        {(s.unfingerprintedCount > 0 || scanning) && <div className="library-inline-actions">
          <small>尚有 {s.unfingerprintedCount} 份资料待核对指纹。</small>
          {scanning ? <button className="library-action" onClick={() => controller.current?.abort()}>取消扫描</button>
            : <button className="library-action" onClick={scan}>核对旧资料指纹</button>}</div>}
        {scanStatus && <p role="status">{scanStatus}</p>}
        {!s.duplicateGroups.length && <p>暂未发现已知的重复项。</p>}
        {s.duplicateGroups.map((group, i) => <div className="dup-group" key={group[0].id}>
          <h4>第 {i + 1} 组 · {group.length} 份</h4>
          <ul className="storage-items">{group.map(entry => <li key={entry.id}><div className="storage-item-main">
            {entry.deletedAt === undefined ? <button className="storage-file-link" onClick={()=>onFile(entry.id)}><bdi>{entry.displayName}</bdi></button> : <bdi>{entry.displayName}</bdi>}
            <small>{sectionName(entry.sectionId)} · {new Date(entry.importedAt).toLocaleDateString('zh-CN')} · {entry.tags.join('、') || '无标签'}</small></div>
            {entry.deletedAt === undefined ? <button className="library-action" onClick={() => void move(entry)}>移入回收站</button>
              : <button className="library-action" onClick={onTrash}>在回收站中</button>}</li>)}</ul></div>)}
      </section>}
    </article>
  </section>
}
