// File System Access 是可选增强：仅在用户点击后的原始调用栈内请求一个文件句柄。
type BackupFileHandle = {
  readonly name: string
  createWritable(): Promise<WritableStream<Blob> & { write(data: Blob): Promise<void> }>
}
type SavePicker = (options: {
  suggestedName: string
  types: { description: string, accept: Record<string, string[]> }[]
}) => Promise<BackupFileHandle>

function picker() {
  return window.isSecureContext
    ? (window as Window & { showSaveFilePicker?: SavePicker }).showSaveFilePicker : undefined
}

export function canChooseBackupLocation() { return typeof picker() === 'function' }

export function chooseBackupFile(suggestedName: string) {
  return picker()?.call(window, {
    suggestedName, types: [{ description: 'ORBIT 个人资料库备份', accept: { 'application/zip': ['.zip'] } }],
  })
}

export function backupFilename(input: string) {
  const name = input.trim()
  if (!name || name === '.' || name === '..' || /[<>:"/\\|?*]/u.test(name)
      || Array.from(name).some(char => char.charCodeAt(0) < 32)) {
    throw new Error('请填写文件名，不要包含路径或特殊符号。')
  }
  return /\.zip$/iu.test(name) ? name : name + '.zip'
}

export async function writeBackupFile(handle: BackupFileHandle, data: Blob, signal: AbortSignal, onFinalizing: () => void) {
  signal.throwIfAborted()
  const stream = await handle.createWritable()
  let aborting: Promise<void> | undefined
  const abort = () => { aborting ??= stream.abort().catch(() => {}) }
  signal.addEventListener('abort', abort, { once: true })
  try {
    signal.throwIfAborted()
    await stream.write(data)
    signal.throwIfAborted()
    // Once close has started, an abort can no longer reliably withdraw the write.
    signal.removeEventListener('abort', abort)
    onFinalizing()
    await stream.close()
  } catch (error) {
    abort()
    await aborting
    throw error
  } finally {
    signal.removeEventListener('abort', abort)
  }
}

// Keep no more than one recent archive referenced. Browsers do not report when a download reaches disk.
let recentDownload: string | undefined
export function downloadBackup(data: Blob, filename: string) {
  const href = URL.createObjectURL(data)
  const link = document.createElement('a')
  link.href = href
  link.download = filename
  document.body.append(link)
  try {
    link.click()
  } finally {
    link.remove()
    if (recentDownload) URL.revokeObjectURL(recentDownload)
    recentDownload = href
    window.setTimeout(() => {
      if (recentDownload === href) { URL.revokeObjectURL(href); recentDownload = undefined }
    }, 60_000)
  }
}
