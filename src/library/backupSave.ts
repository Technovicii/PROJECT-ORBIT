// File System Access 是可选增强：仅在用户点击后的原始调用栈内请求一个文件句柄。
type BackupFileHandle = {
  readonly name: string
  createWritable(): Promise<{
    write(data: Uint8Array<ArrayBuffer>): Promise<void>
    close(): Promise<void>
    abort(): Promise<void>
  }>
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

export class BackupTargetError extends Error {}

// The producer may finish its wrapper, but only the UI can publish the verified file.
// A write promise resolves only when the target accepts that chunk. No read-ahead queue.
export async function openBackupTarget(handle: BackupFileHandle | undefined, signal: AbortSignal, maxDownloadBytes: number) {
  signal.throwIfAborted()
  const disk = handle ? await handle.createWritable().catch(() => {
    throw new BackupTargetError('无法打开目标文件写入，请检查目录权限和可用磁盘空间。')
  }) : undefined
  let state: 'open' | 'closing' | 'finished' | 'aborted' = 'open'
  let aborted: Promise<void> | undefined
  let failure: BackupTargetError | undefined
  let bytes = 0
  // Explicitly bounded download fallback: fixed-size pages avoid one object per tiny ZIP chunk.
  const pages: Uint8Array<ArrayBuffer>[] = []
  const pageBytes = 256 * 1024
  let filled = 0
  function abort() {
    if (state === 'finished') return Promise.resolve()
    state = 'aborted'
    pages.length = 0
    signal.removeEventListener('abort', abort)
    return aborted ??= disk ? disk.abort().catch(() => {}) : Promise.resolve()
  }
  signal.addEventListener('abort', abort, { once: true })
  if (signal.aborted) { await abort(); signal.throwIfAborted() }
  async function write(chunk: Uint8Array<ArrayBuffer>) {
    signal.throwIfAborted()
    if (state !== 'open') throw new BackupTargetError('目标文件已关闭。')
    if (disk) {
      try { await disk.write(chunk) } catch {
        signal.throwIfAborted()
        throw failure = new BackupTargetError('写入目标文件失败，请检查目录权限和磁盘空间。')
      }
    } else {
      if (chunk.byteLength > maxDownloadBytes - bytes) {
        throw failure = new BackupTargetError('ZIP 超过普通下载上限；未发起下载。请使用支持流式另存为的浏览器。')
      }
      let offset = 0
      while (offset < chunk.byteLength) {
        if (!pages.length || filled === pageBytes) { pages.push(new Uint8Array(pageBytes)); filled = 0 }
        const take = Math.min(chunk.byteLength - offset, pageBytes - filled)
        pages[pages.length - 1].set(chunk.subarray(offset, offset + take), filled)
        offset += take
        filled += take
      }
    }
    bytes += chunk.byteLength
  }
  return {
    writable: new WritableStream<Uint8Array<ArrayBuffer>>({ write, abort }),
    get bytes() { return bytes },
    get error() { return failure },
    abort,
    async finish(onFinalizing: () => void) {
      signal.throwIfAborted()
      if (state !== 'open') throw new BackupTargetError('导出未完成，未交付 ZIP。')
      state = 'closing'
      // Once close starts an abort cannot reliably withdraw it.
      signal.removeEventListener('abort', abort)
      onFinalizing()
      try {
        if (disk) {
          await disk.close()
          state = 'finished'
          return undefined
        }
        if (pages.length) pages[pages.length - 1] = pages[pages.length - 1].subarray(0, filled)
        const blob = new Blob(pages, { type: 'application/zip' })
        pages.length = 0
        state = 'finished'
        return blob
      } catch {
        await abort()
        throw new BackupTargetError('无法完成备份文件，请检查可用空间，勿使用未完成的 ZIP。')
      }
    },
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
