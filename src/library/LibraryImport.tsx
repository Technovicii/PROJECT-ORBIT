import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { Plus, X } from 'lucide-react'
import { acceptedFiles, formatSize, inspectFile, maxFileMiB, supportedFiles } from './filePolicy'
import { IMPORT_COMMIT_PHASE, libraryService, storageMessage, type LibraryEntry } from './libraryService'

type ImportResult = {id: number, name: string, bytes: number, kind: 'added' | 'existing' | 'trashed' | 'failed' | 'cancelled', entry?: LibraryEntry, failure?: string}

// 只在当前标签页内保留队列；不把待导入的原件写入持久存储。
function useImportSession() {
  const nextId = useRef(0)
  const [queue, setQueue] = useState<{ id: number, file: File, failure?: string }[]>([])
  const job = useRef<{ controller: AbortController, committing: boolean } | null>(null)
  const [cancelLocked, setCancelLocked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [results, setResults] = useState<ImportResult[]>([])
  const ready = queue.filter(item => !inspectFile(item.file).error)

  function select(files: FileList | null) {
    if (job.current) return
    const items = Array.from(files ?? [], file => ({ id: nextId.current++, file }))
    setStatus('')
    setResults([])
    setQueue(current => [...current, ...items])
  }

  function discard(id: number) {
    if (!job.current) setQueue(current => current.filter(item => item.id !== id))
  }

  function cancel() {
    const current = job.current
    if (!current || current.committing || current.controller.signal.aborted) return
    current.controller.abort()
    setCancelLocked(true)
    setStatus('正在取消导入，请等待当前操作结束…')
  }

  async function save() {
    if (job.current || !ready.length) return
    const current = { controller: new AbortController(), committing: false }
    const { signal } = current.controller
    job.current = current
    setBusy(true)
    setCancelLocked(false)
    let saved = 0, skipped = 0, started = 0
    const batch: ImportResult[] = []
    setResults([])
    try {
      for (const item of ready) {
        if (signal.aborted) break
        const prefix = `正在导入 ${++started} / ${ready.length}：`
        setStatus(prefix + '准备读取文件')
        current.committing = false
        setCancelLocked(false)
        setQueue(queue => queue.map(other => other.id === item.id ? { ...other, failure: undefined } : other))
        try {
          const result = await libraryService.importFileResult(item.file, { signal, onProgress: (phase, done, total) => {
            if (signal.aborted) return
            if (phase === IMPORT_COMMIT_PHASE) {
              current.committing = true
              setCancelLocked(true)
            }
            // 每个阶段单独计数。摘要等不能细分进度的操作只报阶段，不虚构整批百分比。
            const progress = total > 1 && done > 0 ? `（${Math.floor(done / total * 100)}%）` : ''
            setStatus(prefix + phase + progress + (current.committing ? '，本份提交期间不能取消' : ''))
          } })
          // 已提交的文件在任何情况下都算作成功，不因随后取消而重新入队。
          if (result.kind === 'added') saved++
          else skipped++
          batch.push({id:item.id, name:item.file.name, bytes:item.file.size, ...result})
          setQueue(queue => queue.filter(other => item.id !== other.id))
        } catch (error) {
          const cancelled = signal.aborted && error instanceof Error && error.name === 'AbortError'
          const failure = cancelled ? '已取消本次导入，可重试。' : storageMessage(error)
          batch.push({id:item.id, name:item.file.name, bytes:item.file.size, kind:cancelled ? 'cancelled' : 'failed', failure})
          setQueue(queue => queue.map(other => item.id === other.id ? { ...other, failure } : other))
        }
      }
      const remaining = ready.length - saved - skipped
      const unstarted = ready.length - started
      const cancelled = signal.aborted && remaining > 0
      setResults(batch)
      setStatus(`${cancelled ? '已取消导入。' : ''}已保存 ${saved} 份资料${remaining ? `，${remaining} 份未保存` : ''}${
        unstarted ? `（其中 ${unstarted} 份尚未开始）` : ''}`)
    } finally {
      job.current = null
      setBusy(false)
      setCancelLocked(false)
    }
  }

  return { queue, busy, status, ready, results, select, discard, save, cancel, cancelLocked }
}

const ImportSession = createContext<ReturnType<typeof useImportSession> | null>(null)

export function LibraryImportProvider({ children }: { children: ReactNode }) {
  const session = useImportSession()
  return <ImportSession.Provider value={session}>{children}</ImportSession.Provider>
}

type Props = {
  sectionName: (id:string|null) => string, onFile: (id: string) => void, onRestore: (entry: LibraryEntry) => Promise<boolean>,
  onLargest: () => void, onTrash: () => void, onBusy: (busy: boolean) => void, available?: number
}
export function LibraryImport({sectionName, onFile, onRestore, onLargest, onTrash, onBusy, available}: Props) {
  const input = useRef<HTMLInputElement>(null)
  const session = useContext(ImportSession)
  if (!session) throw new Error('LibraryImport requires LibraryImportProvider')
  const { queue, busy, status, ready, results, select, discard, save, cancel, cancelLocked } = session

  const [expanded, setExpanded] = useState(false)
  const [dismissed, setDismissed] = useState<Set<number>>(() => new Set())
  const [pending, setPending] = useState<number>()
  const skipped = results.filter(r => r.kind === 'existing' || r.kind === 'trashed')
  const count = (kind: ImportResult['kind']) => results.filter(r => r.kind === kind).length
  useEffect(() => onBusy(busy), [busy, onBusy])
  return (
    <div className="library-import">
      <input hidden type="file" ref={input} disabled={busy} multiple accept={acceptedFiles} aria-label="选择文件"
        onChange={event => {
          select(event.currentTarget.files)
          event.currentTarget.value = ''
        }} />
      <div className="library-toolbar">
        <div>
          <h2 id="library-heading">我的文件</h2>
          <p className="library-note">{supportedFiles} · 单个文件最大 {maxFileMiB} MiB</p>
          <p className="library-note">新资料先存入「未分类」，导入后可在文件详情中整理。</p>
        </div>
        <button className="library-action solid" disabled={busy} onClick={() => input.current?.click()}>
          <Plus />添加资料
        </button>
      </div>
      {queue.length > 0 && (
        <ul className="library-queue" aria-label="待导入文件">
          {queue.map(({ id, file, failure }) => {
            const { error, type } = inspectFile(file)
            return (
              <li key={id}>
                <div>
                  <strong><bdi>{file.name}</bdi></strong>
                  <small>{type} · {formatSize(file.size)}</small>
                  {(error || failure) && <span role="alert">未保存 · {error || failure}</span>}
                </div>
                <button className="icon-button" disabled={busy} aria-label={`移除 ${file.name}`}
                  onClick={() => discard(id)}><X /></button>
              </li>
            )
          })}
        </ul>
      )}
      {available !== undefined && ready.reduce((n, r) => n + r.file.size, 0) > available &&
        <p className="storage-caution">待导入原件大于本站估算剩余配额。实际占用取决于压缩结果，仍可尝试导入。</p>}
      {ready.length > 0 && (
        <button className="library-action" disabled={busy} onClick={save}>
          {ready.every(item => item.failure) ? '重试导入' : '确认导入'}（{ready.length}）
        </button>
      )}
      {busy && <button className="library-action" disabled={cancelLocked} onClick={cancel}>取消导入</button>}
      {status && <p role="status">{status}</p>}
      {results.length > 0 && <div className="import-results">
        <p role="status">新增 {count('added')} · 已存在 {count('existing')} · 回收站中 {count('trashed')} · 失败 {count('failed')}
          {count('cancelled') > 0 && ` · 已取消 ${count('cancelled')}`}</p>
        {skipped.length > 0 && <p className="library-note">重复跳过 {skipped.length} 份，原始大小 {formatSize(skipped.reduce((n,r) => n + r.bytes,0))}。未新增副本，不计入压缩收益或空间释放。</p>}
        <button className="library-action" aria-expanded={expanded} onClick={() => setExpanded(v=>!v)}>逐项结果（{results.length}）</button>
        {expanded && <ul className="storage-items" aria-label="导入逐项结果">{results.map(r => <li key={r.id}>
          <div className="storage-item-main"><strong><bdi>{r.name}</bdi></strong>
            <small>{r.kind === 'added' ? '已新增' : r.kind === 'existing' ? '已存在' : r.kind === 'trashed' ? '此文件在回收站' : r.failure}</small>
            {r.entry && r.kind !== 'added' && <small>已有资料：<bdi>{r.entry.displayName}</bdi> · {sectionName(r.entry.sectionId)} · {new Date(r.entry.importedAt).toLocaleDateString('zh-CN')}</small>}
          </div>
          {r.entry && r.kind === 'existing' && <button className="library-action" onClick={()=>onFile(r.entry!.id)}>查看已有文件</button>}
          {r.entry && r.kind === 'trashed' && !dismissed.has(r.id) && <div className="library-inline-actions">
            <button className="library-action" disabled={pending !== undefined} onClick={async () => {
              setPending(r.id)
              try { if (await onRestore(r.entry!)) setDismissed(old => new Set(old).add(r.id)) }
              finally { setPending(undefined) }
            }}>恢复并查看</button>
            <button className="library-action" disabled={pending !== undefined} onClick={() => setDismissed(old => new Set(old).add(r.id))}>取消</button></div>}
        </li>)}</ul>}
      </div>}
      {queue.some(r => r.failure?.includes('空间不足')) && <div className="library-inline-actions">
        <button className="library-action" onClick={onLargest}>查看大文件</button><button className="library-action" onClick={onTrash}>查看回收站</button>
      </div>}
    </div>
  )
}
