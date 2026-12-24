import { createContext, useContext, useRef, useState, type ReactNode } from 'react'
import { Plus, X } from 'lucide-react'
import { acceptedFiles, formatSize, inspectFile, maxFileMiB, supportedFiles } from './filePolicy'
import { IMPORT_COMMIT_PHASE, libraryService, storageMessage } from './libraryService'

// 只在当前标签页内保留队列；不把待导入的原件写入持久存储。
function useImportSession() {
  const nextId = useRef(0)
  const [queue, setQueue] = useState<{ id: number, file: File, failure?: string }[]>([])
  const job = useRef<{ controller: AbortController, committing: boolean } | null>(null)
  const [cancelLocked, setCancelLocked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const ready = queue.filter(item => !inspectFile(item.file).error)

  function select(files: FileList | null) {
    if (job.current) return
    const items = Array.from(files ?? [], file => ({ id: nextId.current++, file }))
    setStatus('')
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
    let saved = 0, started = 0
    try {
      for (const item of ready) {
        if (signal.aborted) break
        const prefix = `正在导入 ${++started} / ${ready.length}：`
        setStatus(prefix + '准备读取文件')
        current.committing = false
        setCancelLocked(false)
        setQueue(queue => queue.map(other => other.id === item.id ? { ...other, failure: undefined } : other))
        try {
          await libraryService.importFile(item.file, { signal, onProgress: (phase, done, total) => {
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
          saved++
          setQueue(queue => queue.filter(other => item.id !== other.id))
        } catch (error) {
          const cancelled = signal.aborted && error instanceof Error && error.name === 'AbortError'
          const failure = cancelled ? '已取消本次导入，可重试。' : storageMessage(error)
          setQueue(queue => queue.map(other => item.id === other.id ? { ...other, failure } : other))
        }
      }
      const remaining = ready.length - saved
      const unstarted = ready.length - started
      const cancelled = signal.aborted && remaining > 0
      setStatus(`${cancelled ? '已取消导入。' : ''}已保存 ${saved} 份资料${remaining ? `，${remaining} 份未保存` : ''}${
        unstarted ? `（其中 ${unstarted} 份尚未开始）` : ''}`)
    } finally {
      job.current = null
      setBusy(false)
      setCancelLocked(false)
    }
  }

  return { queue, busy, status, ready, select, discard, save, cancel, cancelLocked }
}

const ImportSession = createContext<ReturnType<typeof useImportSession> | null>(null)

export function LibraryImportProvider({ children }: { children: ReactNode }) {
  const session = useImportSession()
  return <ImportSession.Provider value={session}>{children}</ImportSession.Provider>
}

export function LibraryImport() {
  const input = useRef<HTMLInputElement>(null)
  const session = useContext(ImportSession)
  if (!session) throw new Error('LibraryImport requires LibraryImportProvider')
  const { queue, busy, status, ready, select, discard, save, cancel, cancelLocked } = session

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
      {ready.length > 0 && (
        <button className="library-action" disabled={busy} onClick={save}>
          {ready.every(item => item.failure) ? '重试导入' : '确认导入'}（{ready.length}）
        </button>
      )}
      {busy && <button className="library-action" disabled={cancelLocked} onClick={cancel}>取消导入</button>}
      {status && <p role="status">{status}</p>}
    </div>
  )
}
