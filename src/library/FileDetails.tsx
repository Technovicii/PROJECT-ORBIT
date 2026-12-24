import { useEffect, useRef, useState } from 'react'
import { Download, Trash2, X } from 'lucide-react'
import { libraryService, storageMessage, type LibraryEntry } from './libraryService'

type Props = { entry: LibraryEntry, onClose: () => void }

export function FileDetails({ entry, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])

  async function download() {
    setBusy(true)
    setError('')
    try {
      const data = await libraryService.readOriginal(entry)
      const link = document.createElement('a')
      link.download = entry.name
      link.href = URL.createObjectURL(data)
      try {
        link.click()
      } finally {
        window.setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
      }
    } catch {
      setError('无法取回原件，请重试。资料记录已保留。')
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    setBusy(true)
    setError('')
    try {
      await libraryService.remove(entry.id)
      onClose()
    } catch (reason) {
      setError(`未能删除。${storageMessage(reason)}`)
      setBusy(false)
    }
  }

  return (
    <dialog ref={dialog} className="library-details" aria-labelledby="details-heading"
      onCancel={event => { event.preventDefault(); if (!busy) onClose() }}>
      <div className="library-toolbar">
        <h2 id="details-heading">{confirming ? '删除这份资料？' : '文件详情'}</h2>
        <button className="icon-button" disabled={busy} onClick={onClose} aria-label="关闭详情"><X /></button>
      </div>
      <strong><bdi>{entry.name}</bdi></strong>
      <dl>
        <dt>类型</dt><dd>{entry.type}</dd>
        <dt>大小</dt><dd>{entry.size.toLocaleString('zh-CN')} 字节</dd>
        <dt>导入时间</dt><dd>{new Date(entry.importedAt).toLocaleString('zh-CN')}</dd>
        <dt>资料编号</dt><dd>{entry.id}</dd>
      </dl>
      {confirming && <p>将永久删除资料库中的这份副本，电脑上的源文件不受影响。</p>}
      {error && <p role="alert">{error}</p>}
      <div className="library-buttons">
        {confirming ? (
          <>
            <button className="library-action" disabled={busy}
              onClick={() => { setError(''); setConfirming(false) }}>取消</button>
            <button className="library-action danger" disabled={busy} onClick={remove}>确认删除</button>
          </>
        ) : (
          <>
            <button className="library-action danger" disabled={busy}
              onClick={() => { setError(''); setConfirming(true) }}><Trash2 />删除</button>
            <button className="library-action solid" disabled={busy} onClick={download}><Download />下载原件</button>
          </>
        )}
      </div>
    </dialog>
  )
}
