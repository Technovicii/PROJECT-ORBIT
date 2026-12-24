import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Download, Pencil, Trash2, X } from 'lucide-react'
import { libraryService, storageMessage, type LibraryEntry, type LibrarySection } from './libraryService'

type Props = { entry: LibraryEntry, sections: LibrarySection[], onClose: () => void }

export function FileDetails({ entry, sections, onClose }: Props) {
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
    return () => element.close()
  }, [])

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
            <dt>大小</dt><dd>{entry.size.toLocaleString('zh-CN')} 字节</dd>
            <dt>导入时间</dt><dd>{new Date(entry.importedAt).toLocaleString('zh-CN')}</dd>
            <dt>资料编号</dt><dd>{entry.id}</dd>
          </dl>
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
                <button className="library-action solid" disabled={busy} onClick={download}><Download />下载原件</button>
              </>
            )}
          </div>
        </>
      )}
    </dialog>
  )
}
