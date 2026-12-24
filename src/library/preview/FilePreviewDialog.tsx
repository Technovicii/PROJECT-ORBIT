import { Component, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { Download, X } from 'lucide-react'
import { formatSize } from '../filePolicy'
import { libraryService, storageMessage, type LibraryEntry } from '../libraryService'
import { previewByteLimit, previewKind } from './previewPolicy'
import './previewDialog.css'

const FileRenderer = lazy(() => import('./FileRenderer'))
const ZipBrowser = lazy(() => import('./ZipBrowser'))

// A broken optional viewer (including a missing offline chunk) must not take down the library.
class ViewerBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    return this.state.failed
      ? <p role="alert">无法载入本地预览组件。可关闭后重试，或下载原件。</p> : this.props.children
  }
}

function renderMember(member: File) {
  // The child renderer cannot dispatch a second archive browser.
  return <FileRenderer blob={member} name={member.name} mime={member.type} />
}

type Load = { file?: File, error?: string }
type Props = { entry: LibraryEntry, onClose: () => void }

// Mounted with the original identity as React key. One lifetime per original:
// allow the renderer and archive to clean up before another original can appear.
export function FilePreviewDialog({ entry, onClose }: Props) {
  const { id, name, type, size } = entry
  const kind = previewKind(name, type), limit = previewByteLimit(kind)
  const preflight = !Number.isSafeInteger(size) || size <= 0 ? '文件为空或大小无效，无法预览。'
    : !limit ? '此文件类型暂不支持预览。可以下载原件。'
    : size > limit ? `此文件超过该格式的预览上限（${formatSize(limit)}）；仍可下载原件。` : ''
  const dialog = useRef<HTMLDialogElement>(null)
  const [load, setLoad] = useState<Load>({})
  const [downloadStatus, setDownloadStatus] = useState('')
  const [downloadBusy, setDownloadBusy] = useState(false)
  const [downloadError, setDownloadError] = useState('')
  const downloadJob = useRef<AbortController | undefined>(undefined)
  const releaseDownload = useRef<(() => void) | undefined>(undefined)
  useEffect(() => {
    const element = dialog.current!
    const trigger = document.activeElement
    element.showModal()
    return () => {
      downloadJob.current?.abort()
      releaseDownload.current?.()
      element.close()
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true })
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    if (!preflight) {
      // No Object URL, MIME dispatch or partial rendering before #7 has verified the logical bytes.
      void libraryService.readOriginal({ id, name, type, size }, { signal }, limit).then(blob => {
        if (signal.aborted) return
        if (blob.size !== size || blob.size > limit) {
          setLoad({ error: '原件大小与目录不一致，未显示内容。' })
          return
        }
        setLoad({ file: new File([blob], name, { type: blob.type }) })
      }).catch(reason => {
        if (!signal.aborted) setLoad({ error: '无法预览：' + storageMessage(reason) })
      })
    }
    return () => controller.abort()
  }, [id, name, type, size, limit, preflight])

  async function download() {
    if (downloadJob.current) return
    const controller = new AbortController(), { signal } = controller
    downloadJob.current = controller
    setDownloadBusy(true)
    setDownloadError('')
    setDownloadStatus('正在校验下载原件…')
    try {
      // Same verified download route even for unsupported/over-budget previews.
      const original = await libraryService.readOriginal(entry, { signal })
      if (signal.aborted) return
      releaseDownload.current?.()
      const url = URL.createObjectURL(original)
      let timer: number
      const release = () => {
        window.clearTimeout(timer)
        URL.revokeObjectURL(url)
        releaseDownload.current = undefined
      }
      releaseDownload.current = release
      const a = document.createElement('a')
      a.href = url
      a.download = name
      try { a.click() } catch (error) { release(); throw error }
      timer = window.setTimeout(release, 30_000)
      setDownloadStatus('已发起原件下载，请核对浏览器下载记录。')
    } catch (error) {
      if (!signal.aborted) {
        setDownloadStatus('')
        setDownloadError('未下载原件。' + storageMessage(error))
      }
    } finally {
      if (downloadJob.current === controller) {
        downloadJob.current = undefined
        if (!signal.aborted) setDownloadBusy(false)
      }
    }
  }
  const pending = !preflight && !load.file && !load.error
  return (
    <dialog ref={dialog} aria-labelledby="preview-title" className="file-preview"
      onCancel={event => { event.preventDefault(); if (!document.fullscreenElement) onClose() }}>
      <header className="preview-header">
        <div>
          <span className="preview-kicker">个人资料库 · 本地只读</span>
          <h2 id="preview-title">文件预览</h2>
        </div>
        <button type="button" className="icon-button" aria-label="关闭预览" onClick={onClose}><X /></button>
      </header>
      <div className="preview-meta">
        <h3><bdi>{entry.displayName}</bdi></h3>
        <small>原件：<bdi>{name}</bdi> · <bdi>{type || '未知类型'}</bdi> · {formatSize(size)}</small>
      </div>
      <section className="preview-surface" aria-label="预览内容" tabIndex={0}>
        {preflight ? <p role="status">{preflight}</p> : load.error ? <p role="alert">{load.error}</p>
          : load.file ? <ViewerBoundary><Suspense fallback={<p role="status">正在加载本地预览组件…</p>}>
              {kind === 'zip'
                ? <ZipBrowser file={load.file} renderMember={renderMember} />
                : <FileRenderer blob={load.file} name={name} mime={type} />}
            </Suspense></ViewerBoundary> : <p role="status">正在读取并校验本地原件…</p>}
      </section>
      <footer className="preview-footer">
        <button type="button" className="library-action" disabled={pending || downloadBusy}
          onClick={download}><Download aria-hidden="true" />下载原件</button>
        {downloadError ? <small role="alert">{downloadError}</small>
          : <small role="status">{downloadStatus || (kind === 'zip' ? '此按钮下载整个原始 ZIP。' : '')}</small>}
      </footer>
    </dialog>
  )
}
