import { useEffect, useMemo, useRef, useState } from 'react'
import { Archive, Download, X } from 'lucide-react'
import type { BackupOptions, LibraryBackupData } from './backupArchive'
import { BACKUP_LIMITS, STREAM_BACKUP_LIMITS } from './backupTypes'
import { readStreamBackup, writeStreamBackup } from './streamBackup'
import { backupFilename, canChooseBackupLocation, chooseBackupFile, downloadBackup, openBackupTarget } from './backupSave'
import { formatSize } from './filePolicy'
import { formatStorageBytes } from './storageStats'
import { libraryService, storageMessage, type LibraryEntry } from './libraryService'

type Stage = Awaited<ReturnType<typeof libraryService.beginStagedRestore>>
type Info = Awaited<ReturnType<typeof readStreamBackup>>
type Capture = { files: number, sections: number, bytes: number }
type Job = { controller: AbortController, finalizing: boolean, lastProgress: number, phase: string }
type Preview = { info: Info, name: string, available?: number } &
  ({ stage: Stage, legacy?: never } | { stage?: never, legacy: LibraryBackupData })
type Report = Awaited<ReturnType<typeof writeStreamBackup>> & { excludedTrash: {count:number, storedBytes:number} }
type TrashInfo = { trashCount: number, trashBytes:number, onTrash: () => void }

const bytesText = (bytes: number) => bytes.toLocaleString('zh-CN') + ' 字节'
const capText = (bytes: number) => bytes === 1024 ** 3 ? '1 GiB' : formatSize(bytes)
const cleanupWarning = ' 临时资料可能尚未清理；请关闭此页并重新打开资料库后再试，不要清空站点数据。'
async function release(stage?: Stage) {
  try { await stage?.dispose(); return '' } catch { return cleanupWarning }
}
function capacity(capture: Capture | undefined, large: boolean) {
  const cap = large ? STREAM_BACKUP_LIMITS : BACKUP_LIMITS
  if (!capture) return { over: false, note: '' }
  const rate = Math.max(capture.bytes / cap.totalBytes, capture.files / cap.files, capture.sections / cap.sections)
  const over = rate > 1
  const note = over ? `已超出本保存方式的完整备份上限（原件 ${capText(cap.totalBytes)}、资料和自定义板块各 ${cap.files} 个）。不会截断备份。${large ? '' : '大容量操作需要流式另存为和安全暂存能力；不要清空当前资料库。'}`
    : rate >= 0.9 ? '已接近本保存方式的完整备份上限。请及时导出并在独立空库验证。' : ''
  return { over, note }
}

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

function BackupDialog({ onClose, capture, trashCount, trashBytes, onTrash }: { onClose: () => void, capture?: Capture } & TrashInfo) {
  const dialog = useRef<HTMLDialogElement>(null)
  const running = useRef<Job | null>(null)
  const pendingStage = useRef<Stage | undefined>(undefined)
  const previewTitle = useRef<HTMLHeadingElement>(null)
  const [busy, setBusy] = useState(false)
  const [cancelDisabled, setCancelDisabled] = useState(false)
  const [filename, setFilename] = useState(suggestedName)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [preview, setPreview] = useState<Preview>()
  const [report, setReport] = useState<Report>()
  const [spaceNote, setSpaceNote] = useState('')
  const [progress, setProgress] = useState<{ phase: string, done: number, total: number }>()
  const nativeSave = canChooseBackupLocation()
  const canStage = libraryService.canStageRestore()
  const large = nativeSave && canStage
  const { over, note } = capacity(capture, large)
  const locked = busy || !!preview

  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => {
      if (!running.current?.finalizing) running.current?.controller.abort()
      void release(pendingStage.current)
      pendingStage.current = undefined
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
    const job: Job = { controller: new AbortController(), finalizing: false, lastProgress: 0, phase: '' }
    running.current = job
    setBusy(true)
    setCancelDisabled(false)
    setStatus(label)
    setError('')
    setReport(undefined)
    setSpaceNote('')
    setProgress(undefined)
    return job
  }

  function options(job: Job): BackupOptions {
    return { signal: job.controller.signal, onProgress: (phase, done, total) => {
      if (job.controller.signal.aborted || running.current !== job) return
      const now = performance.now()
      if (job.phase === phase && done !== total && now - job.lastProgress < 180) return
      job.lastProgress = now
      job.phase = phase
      setProgress(total > 0 ? { phase, done, total } : undefined)
      setStatus(total ? `${phase}（${done.toLocaleString('zh-CN')} / ${total.toLocaleString('zh-CN')}）` : phase)
    } }
  }

  function end() {
    setProgress(undefined)
    setSpaceNote('')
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
      const cleanup = start('正在清理预检资料…')
      if (!cleanup) return
      cleanup.finalizing = true
      setCancelDisabled(true)
      pendingStage.current = undefined
      setPreview(undefined)
      void release(preview.stage).then(warning => {
        setStatus('已取消恢复，未写入资料库。' + warning)
        end()
      })
    }
  }

  async function exportZip() {
    if (preview || running.current || over) return
    let name: string
    try { name = backupFilename(filename) } catch (reason) { setStatus(''); setError(message(reason)); return }
    const job = start(nativeSave ? '请选择备份文件名及保存位置…' : '正在准备导出…')
    if (!job) return
    const { signal } = job.controller
    let target: Awaited<ReturnType<typeof openBackupTarget>> | undefined
    let hasHandle = false
    let choosing = true
    try {
      // Do not consume transient user activation by awaiting even a small preflight before the picker.
      const handle = await chooseBackupFile(name)
      hasHandle = !!handle
      choosing = false
      signal.throwIfAborted()
      const opts = options(job)
      setStatus('正在读取已保存资料的一致快照…')
      const snapshot = await storageStep(libraryService.streamingBackupSnapshot(opts))
      signal.throwIfAborted()
      // The live catalog is only a hint. Enforce limits again against this consistent snapshot.
      if ((!handle || !canStage) && snapshot.logicalBytes > BACKUP_LIMITS.totalBytes) {
        throw new Error('原件总量超过本环境的 128 MiB 上限，未交付备份；大容量导出需要流式另存为和安全暂存能力。')
      }
      target = await openBackupTarget(handle, signal, BACKUP_LIMITS.archiveBytes)
      const result = await writeStreamBackup(snapshot, target.writable, opts)
      if ((!handle || !canStage) && result.archiveBytes > BACKUP_LIMITS.archiveBytes) {
        throw new Error('ZIP 超出本环境可安全恢复的 135 MiB 上限；未交付备份。')
      }
      if (result.archiveBytes !== target.bytes) throw new Error('目标已接受的字节数与完整 ZIP 不符。')
      const download = await target.finish(() => {
        job.finalizing = true
        setCancelDisabled(true)
        setStatus(handle ? '正在完成文件写入，请勿关闭此页…' : '正在交付有界下载…')
      })
      if (handle) {
        setStatus(`已写入「${handle.name}」。请在所选位置核对，并在另一空库试恢复。`)
      } else if (download) {
        downloadBackup(download, name)
        setStatus(`已发起下载「${name}」。无法确认实际保存位置或下载是否完成，请在浏览器下载记录中核对。`)
      } else throw new Error('浏览器未交付备份。')
      setReport({...result, excludedTrash:snapshot.excludedTrash})
    } catch (reason) {
      await target?.abort()
      const caution = hasHandle ? ' 若目标位置出现空文件或不完整的 ZIP，请勿用作备份。' : ''
      if (signal.aborted || (reason instanceof Error && reason.name === 'AbortError')) {
        setStatus('已取消导出，未生成已确认的备份。' + caution)
      } else {
        setStatus('')
        const detail = choosing && nativeSave ? '未能打开保存窗口，请检查浏览器权限。' : message(target?.error ?? reason)
        setError('导出失败：' + detail + caution)
      }
    } finally { end() }
  }

  async function prepare(file: File) {
    if (preview || running.current) return
    const job = start('正在检查目标资料库…')
    if (!job) return
    const { signal } = job.controller
    let stage: Stage | undefined
    try {
      await storageStep(libraryService.requireEmptyForRestore())
      signal.throwIfAborted()
      setStatus('正在校验备份结构、原件大小和 SHA-256…')
      const opts = options(job)
      let candidate: Preview
      if (libraryService.canStageRestore()) {
        stage = await storageStep(libraryService.beginStagedRestore(opts))
        const active = stage
        const info = await readStreamBackup(file,
          item => storageStep(active.add(item, opts)), opts, async info => {
            const estimate = await estimatedAvailable()
            signal.throwIfAborted()
            setSpaceNote(`清单声明 ${info.count} 份、原件 ${capText(info.logicalBytes)}。预检会写入临时区，不会向资料列表发布。`
              + (estimate === undefined ? '' : ` 此站点估算可用 ${capText(estimate)}。`))
          })
        candidate = { info, stage, name: file.name }
      } else {
        // A browser without cross-tab staging must be able to restore the small V2 archives
        // it exports. Validate the manifest/declared total BEFORE retaining even its first file.
        if (file.size > BACKUP_LIMITS.archiveBytes) throw new Error('当前浏览器不支持大容量暂存，只能恢复 135 MiB 以内的 ZIP。')
        const files: LibraryBackupData['files'] = []
        let collected = 0
        const info = await readStreamBackup(file, async item => {
          if (collected + item.data.size > BACKUP_LIMITS.totalBytes) throw new Error('原件超过 128 MiB，已停止小容量恢复。')
          collected += item.data.size
          files.push(item)
        }, opts, info => {
          if (info.logicalBytes > BACKUP_LIMITS.totalBytes) throw new Error('本环境小容量恢复上限为 128 MiB 原件，大容量恢复需要支持 Web Locks 的浏览器。')
          setSpaceNote(`小容量恢复：清单声明 ${info.count} 份、原件 ${capText(info.logicalBytes)}，正式提交前不会写入资料库。`)
        })
        candidate = { info, legacy: { sections: info.sections, files }, name: file.name }
      }
      await storageStep(libraryService.requireEmptyForRestore())
      candidate.available = await estimatedAvailable()
      signal.throwIfAborted()
      pendingStage.current = stage
      setPreview(candidate)
      stage = undefined // stage ownership passes to the preview until confirmed or discarded.
      setStatus('预检通过，尚未写入正式资料库。请核对摘要后确认恢复。')
    } catch (reason) {
      const warning = await release(stage)
      if (signal.aborted) setStatus('已取消预检，未写入资料库。' + warning)
      else { setStatus(''); setError('无法恢复：' + message(reason) + warning) }
    } finally { end() }
  }

  async function restore() {
    if (!preview || running.current) return
    const job = start('正在提交恢复事务…')
    if (!job) return
    const { count, sections } = preview.info
    pendingStage.current = undefined
    try {
      const opts = options(job)
      if (preview.stage) await storageStep(preview.stage.commit(preview.info, opts))
      else await storageStep(libraryService.restoreBackup(preview.legacy, opts))
      // Late cancellation or a staging-cleanup error does not undo a confirmed commit.
      job.finalizing = true
      setCancelDisabled(true)
      const warning = await release(preview.stage)
      setStatus(`恢复成功：${count} 份资料、${sections.length} 个自定义板块已保存。` + warning)
    } catch (reason) {
      const warning = await release(preview.stage)
      if (job.controller.signal.aborted) setStatus('已取消恢复，未写入资料库。' + warning)
      else { setStatus(''); setError('恢复失败，本次恢复未写入：' + message(reason) + warning) }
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
        <p className="library-note">只打包已保存的原件及分类，不含待导入文件。新备份为 V2 ZIP，压缩与校验都在本地完成。</p>
        <label>备份文件名<input value={filename} onChange={event => setFilename(event.target.value)}
          maxLength={120} disabled={locked} /></label>
        <p className="library-note">{nativeSave ? '保存方式：流式另存为。边打包边写入所选文件；不会记住目录权限。'
          : '保存方式：有界浏览器下载。最多 128 MiB 原件、135 MiB ZIP；可在下载设置中开启「每次询问保存位置」。'}</p>
        {capture && <p className="library-note">当前目录：{capture.files} 份，原件 {capText(capture.bytes)}。本方式上限：{capText((large ? STREAM_BACKUP_LIMITS : BACKUP_LIMITS).totalBytes)} 原件。</p>}
        {capture && <p className="library-note">按当前目录估算，本次备份包含 {capture.files} 份资料，不含回收站 {trashCount} 份（估计载荷 {formatStorageBytes(trashBytes)}）。其他标签页可能正在修改资料，最终范围以导出时固定的快照为准。若要备份回收站资料，请先恢复。</p>}
        {trashCount > 0 && <button className="library-action" disabled={locked} onClick={()=>{ dismiss(); onTrash() }}>查看回收站</button>}
        {note && <p className="backup-warning">{note}</p>}
        <button className="library-action" disabled={locked || over || !filename.trim()} onClick={exportZip}><Download aria-hidden="true" />导出备份</button>
      </section>
      <section className="backup-section library-form" aria-labelledby="backup-restore-title">
        <h3 id="backup-restore-title">从备份恢复</h3>
        <p className="library-note">只恢复到空库。已有资料（含回收站）或自定义板块时不会合并、覆盖或清空。可在新浏览器配置中验证。</p>
        {capture?.files === 0 && trashCount > 0 && <p className="backup-warning">当前只有回收站资料，也不属于空库；恢复不会自动清空回收站。</p>}
        <p className="library-note">{canStage
          ? '预检时逐份校验并暂存；取消后清理，意外关闭后再次打开资料库会尝试回收。请为暂存、最终副本和处理单件文件留足空间。'
          : '当前环境没有跨页暂存保护，可完整恢复小型 V1/V2（原件合计 128 MiB、ZIP 135 MiB 以内）。更大备份需支持 Web Locks 的浏览器。'}</p>
        <label>选择备份 ZIP<input type="file" accept=".zip,application/zip" aria-label="选择备份 ZIP" disabled={locked}
          onChange={event => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; if (file) void prepare(file) }} /></label>
        {preview && <div className="backup-preview">
          <h4 ref={previewTitle} tabIndex={-1}>恢复预检摘要</h4>
          <dl>
            <dt>备份文件</dt><dd><bdi>{preview.name}</bdi></dd>
            <dt>资料</dt><dd>{preview.info.count} 份</dd>
            <dt>自定义板块</dt><dd>{preview.info.sections.length} 个（含空板块）</dd>
            <dt>原件合计</dt><dd>{preview.info.logicalBytes.toLocaleString('zh-CN')} 字节</dd>
            <dt>备份格式 / ZIP</dt><dd>V{preview.info.formatVersion} / {bytesText(preview.info.archiveBytes)}</dd>
            {preview.stage && <><dt>已暂存的库内载荷</dt><dd>{bytesText(preview.stage.storedBytes)}</dd></>}
            <dt>站点可用空间估计</dt><dd>{preview.available === undefined ? '浏览器未提供' : formatSize(preview.available)}</dd>
          </dl>
          <p className="library-note">这是本站存储配额估计，不是磁盘剩余空间，也不保证写入成功。</p>
          {preview.available !== undefined && preview.info.logicalBytes > preview.available &&
            <p className="library-note">备份原件大于估算的站点可用空间；若提交时空间不足，正式资料库不会写入。</p>}
          <button className="library-action solid" disabled={busy} onClick={restore}>确认恢复</button>
        </div>}
      </section>
      <div className="backup-feedback">
        <p role="status" aria-live="polite" aria-atomic="true">{status}</p>
        {busy && progress && <progress aria-label={progress.phase} max={progress.total} value={progress.done} />}
        {spaceNote && <p className="library-note">{spaceNote}</p>}
        {report && <dl aria-label="导出统计">
          <dt>逻辑原件</dt><dd>{bytesText(report.logicalBytes)}</dd>
          <dt>库内载荷</dt><dd>{bytesText(report.storedBytes)}</dd>
          <dt>实际纳入资料</dt><dd>{report.deflated + report.stored} 份</dd>
          <dt>未纳入的回收站资料</dt><dd>{report.excludedTrash.count} 份（{formatStorageBytes(report.excludedTrash.storedBytes)}）</dd>
          <dt>实际 ZIP</dt><dd>{bytesText(report.archiveBytes)}</dd>
          <dt>ZIP 内的原件</dt><dd>{report.deflated} 份 DEFLATE，{report.stored} 份 STORE</dd>
        </dl>}
        {error && <p role="alert">{error}</p>}
        {locked && <button className="library-action" disabled={cancelDisabled} onClick={cancel}>取消操作</button>}
      </div>
    </dialog>
  )
}

export function LibraryBackup({ files, sections, ...trash }: { files?: LibraryEntry[], sections?: number } & TrashInfo) {
  const capture = useMemo(() => files && sections !== undefined
    ? { files: files.length, sections, bytes: files.reduce((total, file) => total + file.size, 0) } : undefined, [files, sections])
  const { note } = capacity(capture, canChooseBackupLocation() && libraryService.canStageRestore())
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  return <>
    <button ref={trigger} className="library-action" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      <Archive aria-hidden="true" />备份与恢复
    </button>
    {!open && note && <p className="library-note">{note}</p>}
    {open && <BackupDialog {...trash} capture={capture} onClose={() => { setOpen(false); trigger.current?.focus() }} />}
  </>
}
