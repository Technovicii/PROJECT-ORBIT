import { sha256 } from '@noble/hashes/sha2.js'
import { checkBackupAbort, requireBackup } from './backupTypes'

// ZIP members only: use the owner-approved incremental SHA-256 implementation.
// Each awaited update consumes its input before the producer recycles the buffer.
export class BackupHash {
  private readonly hash = sha256.create()
  private read = 0
  private lastYield = performance.now()
  readonly size: number
  readonly signal?: AbortSignal

  constructor(size: number, signal?: AbortSignal) {
    this.size = size
    this.signal = signal
  }

  get bytes() { return this.read }

  async update(chunk: Uint8Array) {
    checkBackupAbort(this.signal)
    requireBackup(this.read + chunk.length <= this.size, '原件实际字节数超出声明大小。')
    // A native decoder may deliver a burst; bound synchronous SHA work and occasionally
    // yield a task (not only a microtask) so pending input/cancel events can run.
    for (let i = 0; i < chunk.length; i += 128 * 1024) {
      const part = chunk.subarray(i, i + 128 * 1024)
      this.hash.update(part)
      this.read += part.length
      if (performance.now() - this.lastYield >= 12) {
        await new Promise<void>(resolve => setTimeout(resolve, 0))
        this.lastYield = performance.now()
        checkBackupAbort(this.signal)
      }
    }
  }

  finish() {
    checkBackupAbort(this.signal)
    requireBackup(this.read === this.size, '原件实际读取长度与声明大小不一致。')
    return Array.from(this.hash.digest(), b => b.toString(16).padStart(2, '0')).join('')
  }
}
