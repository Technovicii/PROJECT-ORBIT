import { useRef, useState } from 'react'
import { Plus, X } from 'lucide-react'
import { acceptedFiles, formatSize, inspectFile, maxFileMiB, supportedFiles } from './filePolicy'
import { libraryService, storageMessage } from './libraryService'

export function LibraryImport() {
  const input = useRef<HTMLInputElement>(null)
  const nextId = useRef(0)
  const [queue, setQueue] = useState<{ id: number, file: File, failure?: string }[]>([])
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const ready = queue.filter(item => !inspectFile(item.file).error)

  function select(files: FileList | null) {
    const items = Array.from(files ?? [], file => ({ id: nextId.current++, file }))
    setStatus('')
    setQueue(current => [...current, ...items])
  }

  async function save() {
    setBusy(true)
    let saved = 0
    for (const [index, item] of ready.entries()) {
      setStatus(`正在导入 ${index + 1} / ${ready.length}`)
      try {
        await libraryService.importFile(item.file)
        saved++
        setQueue(current => current.filter(other => item.id !== other.id))
      } catch (error) {
        const failure = storageMessage(error)
        setQueue(current => current.map(other => item.id === other.id ? { ...item, failure } : other))
      }
    }
    const failed = ready.length - saved
    setStatus(`已保存 ${saved} 份资料${failed ? `，${failed} 份未保存` : ''}`)
    setBusy(false)
  }

  return (
    <div className="library-import">
      <input hidden type="file" ref={input} multiple accept={acceptedFiles} aria-label="选择文件"
        onChange={event => {
          select(event.currentTarget.files)
          event.currentTarget.value = ''
        }} />
      <div className="library-toolbar">
        <div>
          <h2 id="library-heading">我的文件</h2>
          <p className="library-note">{supportedFiles} · 单个文件最大 {maxFileMiB} MiB</p>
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
                  onClick={() => setQueue(current => current.filter(item => item.id !== id))}><X /></button>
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
      {status && <p role="status">{status}</p>}
    </div>
  )
}
