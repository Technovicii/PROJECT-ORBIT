import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Download, Eye, Pencil, Trash2, X } from 'lucide-react'
import { libraryService, storageMessage, type LibraryEntry, type LibrarySection } from './libraryService'

type Props = { entry: LibraryEntry, sections: LibrarySection[], focusPreview: boolean, onPreview: () => void, onClose: () => void }

const bytes = (size: number) => `${size.toLocaleString('zh-CN')} 字节`

// 展示导入时随目录保存的信息。浏览列表和详情均不读取原件，不把这份记录当作实时校验。
function StorageDetails({ entry }: { entry: LibraryEntry }) {
  const { size, storage } = entry
  const legacy = storage === undefined
  const storedSize = legacy ? size : storage?.storedSize
  const codec = legacy ? '旧版原始载荷' : storage?.codec === 'raw' ? '未压缩'
    : storage?.codec === 'gzip' ? '无损压缩（gzip）' : '未知编码'
  const valid = typeof storedSize === 'number' && Number.isSafeInteger(storedSize) && storedSize >= 0
  const savings = valid ? size - storedSize : undefined
  const hasDigest = typeof storage?.sha256 === 'string' && /^[0-9a-f]{64}$/i.test(storage.sha256)
  return <>
    <dt>原件大小</dt><dd>{bytes(size)}</dd>
    <dt>载荷大小</dt><dd>{valid ? bytes(storedSize) : '未知'}</dd>
    <dt>存储方式</dt><dd>{codec}</dd>
    <dt>节省载荷</dt><dd>{savings !== undefined && size > 0
      ? `${bytes(savings)}（${(100 * savings / size).toLocaleString('zh-CN', { maximumFractionDigits: 2 })}%）`
      : '未知'}</dd>
    <dt>完整性基准</dt><dd>{legacy ? '无历史 SHA-256 基准' : hasDigest ? '已记录 SHA-256，取回时复核' : 'SHA-256 基准异常'}</dd>
  </>
}

export function FileDetails({ entry, sections, focusPreview, onPreview, onClose }: Props) {
  const previewButton = useRef<HTMLButtonElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const [mode, setMode] = useState<'view' | 'edit' | 'confirm'>('view')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [sectionId, setSectionId] = useState('')
  const [tags, setTags] = useState('')
  const section = entry.sectionId === null ? '未分类' : sections.find(item => item.id === entry.sectionId)?.name ?? '未知板块'

  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    if (focusPreview) previewButton.current?.focus()
    return () => element.close()
  }, [focusPreview])

  function switchMode(next: typeof mode) {
    setError('')
    setNotice('')
    if (next === 'edit') {
      setDisplayName(entry.displayName)
      setSectionId(entry.sectionId ?? '')
      setTags(entry.tags.join('，'))
    }
    setMode(next)
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !displayName.trim()) return
    setBusy(true)
    setError('')
    try {
      await libraryService.updateMetadata(entry.id, {
        displayName, sectionId: sectionId || null, tags: tags.split(/[,，]/),
      })
      setNotice('资料信息已保存。')
      setMode('view')
    } catch (reason) {
      setError(storageMessage(reason))
    } finally {
      setBusy(false)
    }
  }

  async function download() {
    setBusy(true)
    setError('')
    try {
      setNotice('正在读取原件…')
      const data = await libraryService.readOriginal(entry, { onProgress: phase => setNotice(phase + '…') })
      const link = document.createElement('a')
      link.download = entry.name
      link.href = URL.createObjectURL(data)
      try {
        link.click()
      } finally {
        window.setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
      }
    } catch (reason) {
      setError(`未下载原件。${storageMessage(reason)}`)
    } finally {
      setNotice('')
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
        <h2 id="details-heading">{mode === 'confirm' ? '删除这份资料？' : '文件详情'}</h2>
        <button className="icon-button" disabled={busy} onClick={onClose} aria-label="关闭详情"><X /></button>
      </div>
      {mode === 'edit' ? (
        <form className="library-form" onSubmit={save}>
          <label>显示名<input autoFocus value={displayName} required disabled={busy}
            onChange={event => setDisplayName(event.target.value)} /></label>
          <label>主板块<select value={sectionId} disabled={busy} onChange={event => setSectionId(event.target.value)}>
            <option value="">未分类</option>
            {sections.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></label>
          <label>标签<input value={tags} disabled={busy} aria-describedby="tags-help"
            placeholder="例如：2026 学年，奖学金" onChange={event => setTags(event.target.value)} /></label>
          <small id="tags-help" className="library-note">选填；多个标签用中文或英文逗号分隔。</small>
          <p className="library-note">只更新资料信息，不改变原文件「<bdi>{entry.name}</bdi>」。</p>
          {error && <p role="alert">{error}</p>}
          <div className="library-buttons">
            <button type="button" className="library-action" disabled={busy} onClick={() => switchMode('view')}>取消</button>
            <button className="library-action solid" disabled={busy || !displayName.trim()} type="submit">保存修改</button>
          </div>
        </form>
      ) : (
        <>
          <strong><bdi>{entry.displayName}</bdi></strong>
          <dl>
            <dt>原文件名</dt><dd><bdi>{entry.name}</bdi></dd>
            <dt>主板块</dt><dd><bdi>{section}</bdi></dd>
            <dt>标签</dt><dd>{entry.tags.length ? <span className="library-tags">
              {entry.tags.map(tag => <bdi key={tag}>{tag}</bdi>)}</span> : '未设置'}</dd>
            <dt>类型</dt><dd>{entry.type}</dd>
            <StorageDetails entry={entry} />
            <dt>导入时间</dt><dd>{new Date(entry.importedAt).toLocaleString('zh-CN')}</dd>
            <dt>资料编号</dt><dd>{entry.id}</dd>
          </dl>
          {mode === 'view' && <p className="library-note storage-note">
            载荷是库内文件数据，不含数据库开销，不代表实际磁盘占用。详情显示保存时的记录；SHA-256 不是加密或签名。
          </p>}
          {mode === 'confirm' && <p>将永久删除资料库中的这份副本，电脑上的源文件不受影响。</p>}
          {notice && <p role="status">{notice}</p>}
          {error && <p role="alert">{error}</p>}
          <div className="library-buttons">
            {mode === 'confirm' ? (
              <>
                <button className="library-action" disabled={busy} onClick={() => switchMode('view')}>取消</button>
                <button className="library-action danger" disabled={busy} onClick={remove}>确认删除</button>
              </>
            ) : (
              <>
                <button className="library-action danger" disabled={busy} onClick={() => switchMode('confirm')}><Trash2 />删除</button>
                <button className="library-action" disabled={busy} onClick={() => switchMode('edit')}><Pencil />编辑资料</button>
                <button className="library-action" ref={previewButton} disabled={busy} onClick={onPreview} aria-haspopup="dialog"><Eye />预览</button>
                <button className="library-action solid" disabled={busy} onClick={download}><Download />下载原件</button>
              </>
            )}
          </div>
        </>
      )}
    </dialog>
  )
}
