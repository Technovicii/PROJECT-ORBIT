import { useEffect, useRef, useState } from 'react'
import { Archive, Download, X } from 'lucide-react'
import { decodeBackup, encodeBackup, type BackupOptions, type LibraryBackupData } from './backupArchive'
import { backupFilename, canChooseBackupLocation, chooseBackupFile, downloadBackup, writeBackupFile } from './backupSave'
import { formatSize } from './filePolicy'
import { libraryService, storageMessage } from './libraryService'

type Job = { controller: AbortController, finalizing: boolean }
type Preview = { data: LibraryBackupData, name: string, bytes: number, available?: number }

async function storageStep<T>(work: Promise<T>): Promise<T> {
  try { return await work } catch (error) { throw new Error(storageMessage(error)) }
}

async function estimatedAvailable() {
  try {
    const estimate = await navigator.storage?.estimate?.()
    const { quota, usage } = estimate ?? {}
    if (quota !== undefined && usage !== undefined && Number.isFinite(quota) && Number.isFinite(usage)) {
      return Math.max(0, quota - usage)
    }
  } catch { /* Optional and sometimes unavailable in private browsing. */ }
}

function message(error: unknown) { return error instanceof Error ? error.message : '操作失败，请重试。' }
function suggestedName() {
  const now = new Date()
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 19)
  return 'ORBIT-个人资料库-' + local.replace('T', '_').replaceAll(':', '-') + '.zip'
}

function BackupDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const running = useRef<Job | null>(null)
  const previewTitle = useRef<HTMLHeadingElement>(null)
  const [busy, setBusy] = useState(false)
  const [cancelDisabled, setCancelDisabled] = useState(false)
  const [filename, setFilename] = useState(suggestedName)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [preview, setPreview] = useState<Preview>()
  const nativeSave = canChooseBackupLocation()
  const locked = busy || !!preview

  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => {
      if (!running.current?.finalizing) running.current?.controller.abort()
      element.close()
    }
  }, [])

  useEffect(() => { if (preview) previewTitle.current?.focus() }, [preview])

  function dismiss() {
    if (running.current || preview) return
    // Close before React removes the dialog so the browser can restore keyboard focus.
    dialog.current?.close()
    onClose()
  }

  function start(label: string) {
    if (running.current) return
    const job: Job = { controller: new AbortController(), finalizing: false }
    running.current = job
    setBusy(true)
    setCancelDisabled(false)
    setStatus(label)
    setError('')
    return job
  }

  function options(job: Job): BackupOptions {
    return { signal: job.controller.signal, onProgress: (phase, done, total) => {
      if (!job.controller.signal.aborted) setStatus(total ? `${phase}（${done} / ${total}）` : phase)
    } }
  }

  function end() {
    running.current = null
    setBusy(false)
    setCancelDisabled(false)
  }

  function cancel() {
    const job = running.current
    if (job) {
      if (job.finalizing || job.controller.signal.aborted) return
      setStatus('正在取消，请等待操作结束…')
      setCancelDisabled(true)
      job.controller.abort()
    } else if (preview) {
      setPreview(undefined)
      setStatus('已取消恢复，未写入资料库。')
    }
  }

  async function exportZip() {
    if (preview || running.current) return
    let name: string
    try { name = backupFilename(filename) } catch (reason) { setStatus(''); setError(message(reason)); return }
    const job = start(nativeSave ? '请选择备份文件名及保存位置…' : '正在准备导出…')
    if (!job) return
    const { signal } = job.controller
    let hasTarget = false
    let saving = false
    try {
      // Must precede every await: a slow snapshot/hash would consume transient user activation.
      const handle = await chooseBackupFile(name)
      hasTarget = !!handle
      signal.throwIfAborted()
      setStatus('正在读取已保存资料的一致快照…')
      const data = await storageStep(libraryService.backupSnapshot(options(job)))
      signal.throwIfAborted()
      const archive = await encodeBackup(data, options(job))
      signal.throwIfAborted()
      saving = true
      if (handle) {
        setStatus('正在写入所选备份文件…')
        await writeBackupFile(handle, archive, signal, () => {
          job.finalizing = true
          setCancelDisabled(true)
          setStatus('正在完成文件写入，请勿关闭此页…')
        })
        setStatus(`已写入「${handle.name}」。浏览器未提供完整路径，请在所选位置核对备份。`)
      } else {
        downloadBackup(archive, name)
        setStatus(`已发起下载「${name}」。无法确认实际保存位置或下载是否完成，请在浏览器下载记录中核对。`)
      }
    } catch (reason) {
      const caution = hasTarget ? ' 若目标位置出现空文件或不完整的 ZIP，请勿用作备份。' : ''
      if (signal.aborted || (reason instanceof Error && reason.name === 'AbortError')) {
        setStatus('已取消导出，未生成已确认的备份。' + caution)
      } else {
        setStatus('')
        const detail = saving ? '目标可能不可写或空间不足，请检查目录权限和磁盘空间。'
          : !hasTarget && nativeSave && reason instanceof DOMException ? '未能打开保存窗口，请检查浏览器权限。' : message(reason)
        setError('导出失败：' + detail + caution)
      }
    } finally { end() }
  }

  async function prepare(file: File) {
    if (preview || running.current) return
    const job = start('正在检查目标资料库…')
    if (!job) return
    const { signal } = job.controller
    try {
      await storageStep(libraryService.requireEmptyForRestore())
      signal.throwIfAborted()
      setStatus('正在校验备份结构、原件大小和 SHA-256…')
      const data = await decodeBackup(file, options(job))
      signal.throwIfAborted()
      await storageStep(libraryService.requireEmptyForRestore())
      const available = await estimatedAvailable()
      signal.throwIfAborted()
      setPreview({ data, name: file.name, bytes: data.files.reduce((sum, { data }) => sum + data.size, 0), available })
      setStatus('预检通过，尚未写入。请核对摘要后确认恢复。')
    } catch (reason) {
      if (signal.aborted) setStatus('已取消预检，未写入资料库。')
      else { setStatus(''); setError('无法恢复：' + message(reason)) }
    } finally { end() }
  }

  async function restore() {
    if (!preview || running.current) return
    const job = start('正在提交恢复事务…')
    if (!job) return
    const count = preview.data.files.length
    const sections = preview.data.sections.length
    try {
      await storageStep(libraryService.restoreBackup(preview.data, options(job)))
      // The service promise resolves only after the transaction committed. A late cancel cannot undo it.
      setStatus(`恢复成功：${count} 份资料、${sections} 个自定义板块已保存。`)
    } catch (reason) {
      if (job.controller.signal.aborted) setStatus('已取消恢复，未写入资料库。')
      else { setStatus(''); setError('恢复失败，本次恢复未写入：' + message(reason)) }
    } finally { setPreview(undefined); end() }
  }

  return (
    <dialog ref={dialog} className="library-details library-backup" aria-labelledby="backup-heading"
      onCancel={event => { event.preventDefault(); if (locked) cancel(); else dismiss() }}>
      <header className="library-toolbar">
        <h2 id="backup-heading">备份与恢复</h2>
        <button className="icon-button" aria-label="关闭" disabled={locked} onClick={dismiss}><X /></button>
      </header>
      <p className="backup-warning">备份未加密，可能含成绩单、证书等敏感资料。请保存在自己保管的独立物理磁盘上，并在另一空库验证可恢复。不同分区不等于独立磁盘，请保留原件。</p>
      <section className="backup-section library-form" aria-labelledby="backup-export-title">
        <h3 id="backup-export-title">导出完整资料库</h3>
        <p className="library-note">只打包本资料库中已保存的原件及分类，不包含待导入文件。不上传到网络。</p>
        <label>备份文件名<input value={filename} onChange={event => setFilename(event.target.value)}
          maxLength={120} disabled={locked} /></label>
        <p className="library-note">{nativeSave ? '保存方式：另存为。可选择文件名和位置；不会记住目录权限。'
          : '保存方式：浏览器下载。可在浏览器下载设置中开启「每次询问保存位置」。'}</p>
        <button className="library-action" disabled={locked || !filename.trim()} onClick={exportZip}><Download aria-hidden="true" />导出备份</button>
      </section>
      <section className="backup-section library-form" aria-labelledby="backup-restore-title">
        <h3 id="backup-restore-title">从备份恢复</h3>
        <p className="library-note">只恢复到空库。已有资料或自定义板块时不会合并、覆盖或清空。可在新浏览器配置中验证。</p>
        <label>选择备份 ZIP<input type="file" accept=".zip,application/zip" aria-label="选择备份 ZIP" disabled={locked}
          onChange={event => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; if (file) void prepare(file) }} /></label>
        {preview && <div className="backup-preview">
          <h4 ref={previewTitle} tabIndex={-1}>恢复预检摘要</h4>
          <dl>
            <dt>备份文件</dt><dd><bdi>{preview.name}</bdi></dd>
            <dt>资料</dt><dd>{preview.data.files.length} 份</dd>
            <dt>自定义板块</dt><dd>{preview.data.sections.length} 个（含空板块）</dd>
            <dt>原件合计</dt><dd>{preview.bytes.toLocaleString('zh-CN')} 字节</dd>
            <dt>站点可用空间估计</dt><dd>{preview.available === undefined ? '浏览器未提供' : formatSize(preview.available)}</dd>
          </dl>
          <p className="library-note">这是本站存储配额估计，不是磁盘剩余空间，也不保证写入成功。</p>
          {preview.available !== undefined && preview.bytes > preview.available &&
            <p className="library-note">备份原件大于估算的站点可用空间；空间不足时不会写入。</p>}
          <button className="library-action solid" disabled={busy} onClick={restore}>确认恢复</button>
        </div>}
      </section>
      <div className="backup-feedback">
        <p role="status" aria-live="polite" aria-atomic="true">{status}</p>
        {error && <p role="alert">{error}</p>}
        {locked && <button className="library-action" disabled={cancelDisabled} onClick={cancel}>取消操作</button>}
      </div>
    </dialog>
  )
}

export function LibraryBackup() {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  return <>
    <button ref={trigger} className="library-action" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      <Archive aria-hidden="true" />备份与恢复
    </button>
    {open && <BackupDialog onClose={() => { setOpen(false); trigger.current?.focus() }} />}
  </>
}
