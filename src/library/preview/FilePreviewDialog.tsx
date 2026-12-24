import { Component, lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Download, Maximize2, Minimize2, X } from 'lucide-react'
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

const compact = window.matchMedia('(width < 960px)')

export function FilePreviewDialog({ entry, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [mobile, setMobile] = useState(compact.matches)
  const [expanded, setExpanded] = useState(false)
  const modal = mobile || expanded
  const identity = JSON.stringify([entry.id, entry.name, entry.type, entry.size, entry.storage?.sha256])

  const listPosition = useRef<{ top: number, opened: number } | null>(null)

  useLayoutEffect(() => {
    const element = dialog.current!
    const main = element.closest('main')!
    const sync = () => setMobile(compact.matches)
    compact.addEventListener('change', sync)
    return () => {
      compact.removeEventListener('change', sync)
      const anchor = main.querySelector<HTMLElement>('.library-row-preview[aria-expanded=true]')
      const before = anchor?.getBoundingClientRect().top
      const saved = listPosition.current
      const unchanged = main.scrollTop === saved?.opened
      element.close()
      main.style.removeProperty('--preview-width')
      if (unchanged && saved) main.scrollTop = saved.top
      else if (anchor && before !== undefined) main.scrollTop += anchor.getBoundingClientRect().top - before
      listPosition.current = null
    }
  }, [])

  useLayoutEffect(() => {
    const element = dialog.current!
    const main = element.closest('main')!
    const row = main.querySelector<HTMLElement>('.library-row-preview[aria-expanded=true]')
    const top = main.scrollTop, offset = row?.getBoundingClientRect().top
    if (element.open) element.close()
    if (modal) element.showModal()
    else element.show()
    if (!listPosition.current) {
      if (row && offset !== undefined) main.scrollTop += row.getBoundingClientRect().top - offset
      listPosition.current = { top, opened: main.scrollTop }
    } else main.scrollTop = top
  }, [modal])

  useEffect(() => {
    if (modal) return
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape' && !event.defaultPrevented && !document.fullscreenElement
        && !document.querySelector('dialog:modal')) {
        event.preventDefault()
        onClose()
      }
    }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [modal, onClose])

  function resize(width: number) {
    const main = dialog.current!.closest('main')!
    main.style.setProperty('--preview-width', Math.round(width) + 'px')
  }

  return (
    <dialog ref={dialog} aria-labelledby="preview-title" className="file-preview"
      onCancel={event => { event.preventDefault(); if (!document.fullscreenElement) onClose() }}>
      {!modal && <div className="preview-divider" role="separator" tabIndex={0}
        aria-label="调整预览栏宽度" aria-orientation="vertical"
        onPointerDown={event => {
          if (event.button === 0 && event.isPrimary) event.currentTarget.setPointerCapture(event.pointerId)
        }}
        onPointerMove={event => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) resize(window.innerWidth - event.clientX)
        }}
        onKeyDown={event => {
          if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
          event.preventDefault()
          resize(dialog.current!.offsetWidth + (event.key === 'ArrowLeft' ? 32 : -32))
        }} />}
      <header className="preview-header">
        <div>
          <span className="preview-kicker">个人资料库 · 本地只读</span>
          <h2 id="preview-title">文件预览</h2>
        </div>
        {!mobile && <button type="button" className="icon-button" aria-label={expanded ? '收起预览' : '展开预览'}
          onClick={() => setExpanded(!expanded)}>{expanded ? <Minimize2 /> : <Maximize2 />}</button>}
        <button type="button" className="icon-button" aria-label="关闭预览" onClick={onClose}><X /></button>
      </header>
      <PreviewSession key={identity} entry={entry} />
    </dialog>
  )
}

// A new original always owns a fresh verification, renderer and download lifetime.
function PreviewSession({ entry }: Pick<Props, 'entry'>) {
  const { id, name, type, size } = entry
  const kind = previewKind(name, type), limit = previewByteLimit(kind)
  const preflight = !Number.isSafeInteger(size) || size <= 0 ? '文件为空或大小无效，无法预览。'
    : !limit ? '此文件类型暂不支持预览。可以下载原件。'
    : size > limit ? `此文件超过该格式的预览上限（${formatSize(limit)}）；仍可下载原件。` : ''
  const [load, setLoad] = useState<Load>({})
  const [downloadStatus, setDownloadStatus] = useState('')
  const [downloadBusy, setDownloadBusy] = useState(false)
  const [downloadError, setDownloadError] = useState('')
  const downloadJob = useRef<AbortController | undefined>(undefined)
  const releaseDownload = useRef<(() => void) | undefined>(undefined)
  useEffect(() => () => {
    downloadJob.current?.abort()
    releaseDownload.current?.()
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
    <>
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
    </>
  )
}
