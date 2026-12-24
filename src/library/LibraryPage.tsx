import { useEffect, useState, type ReactNode } from 'react'
import { ChevronRight, FileImage, FileText, HardDrive } from 'lucide-react'
import { library } from '../navigation'
import { formatSize } from './filePolicy'
import { libraryService, storageMessage, type LibraryEntry } from './libraryService'
import { LibraryImport } from './LibraryImport'
import { FileDetails } from './FileDetails'
import './library.css'

const date = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })

export function LibraryPage({ children }: { children: ReactNode }) {
  const [files, setFiles] = useState<LibraryEntry[]>()
  const [selected, setSelected] = useState<string>()
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const entry = files?.find(file => file.id === selected)

  useEffect(() => libraryService.watchEntries(setFiles, reason => setError(storageMessage(reason))), [attempt])

  return (
    <section className="library" data-module={library.id} aria-labelledby="library-heading">
      <LibraryImport />
      <p className="library-note local-note">
        <HardDrive />资料仅保存在当前浏览器。清除站点数据会丢失副本，请保留电脑上的原件。
      </p>
      {error ? (
        <div role="alert">
          无法加载文件列表。{error}
          <button className="library-action" onClick={() => { setError(''); setAttempt(attempt + 1) }}>重新加载</button>
        </div>
      ) : !files ? <p role="status">正在读取资料…</p> : files.length === 0 ? (
        <div className="placeholder library-empty">
          {children}
          <h2>个人资料库</h2>
          <p>还没有文件。点击「添加资料」，保存课程讲义、校务通知、成绩单或证书的副本。</p>
        </div>
      ) : (
        <div className="library-files">
          <p>共 {files.length} 份资料 · {formatSize(files.reduce((sum, file) => sum + file.size, 0))}</p>
          <ul aria-label="已保存文件">
            {files.map(file => {
              const Icon = file.type.startsWith('image/') ? FileImage : FileText
              return (
                <li key={file.id}>
                  <button className="library-row" onClick={() => setSelected(file.id)} aria-haspopup="dialog">
                    <span className="module-icon"><Icon /></span>
                    <span className="library-name">
                      <strong><bdi>{file.name}</bdi></strong>
                      <small>{formatSize(file.size)} · 编号 {file.id.slice(0, 8)}</small>
                    </span>
                    <time dateTime={new Date(file.importedAt).toISOString()}>{date.format(file.importedAt)}</time>
                    <ChevronRight />
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      )}
      {entry && <FileDetails entry={entry} onClose={() => setSelected(undefined)} />}
    </section>
  )
}
