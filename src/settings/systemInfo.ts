// Native field failures are independent. A partial snapshot is not an IPC failure.
export interface VolumeInfo {
  mountPoint: string | null
  totalBytes: number | null
  availableBytes: number | null
}
export interface SystemInfo {
  appVersion: string | null
  runtime: 'web' | 'desktop-dev' | 'desktop-release'
  osVersion: string | null
  cpuArch: string | null
  cpuArchKind: 'device' | 'process' | null
  totalMemoryBytes: number | null
  appDataDir: string | null
  volume: VolumeInfo | null
  fieldErrors: Record<string, string>
}

const unavailable = '暂不可用'
export class InvalidSystemInfo extends Error {
  constructor() { super('桌面返回的数据格式不正确。') }
}
const record = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
const bytes = (v: unknown): number | null =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null

function plain(v: unknown, max: number): string | null {
  // Do not trim or shorten a valid path: copying must retain its exact contents.
  if (typeof v !== 'string' || !v.trim() || v.length > max) return null
  for (let i = 0; i < v.length; i++) if (v.charCodeAt(i) < 32 || v.charCodeAt(i) === 127) return null
  return v
}

export function parseDesktopInfo(raw: unknown): SystemInfo {
  if (!record(raw) || (raw.runtime !== 'desktop-dev' && raw.runtime !== 'desktop-release')) {
    throw new InvalidSystemInfo()
  }
  const fieldErrors: Record<string,string> = {}
  // Native errors may include sensitive platform or account details. Export only
  // known field names and a fixed message, never raw exception / diagnostic text.
  const field = <T>(key: string, value: T | null) => {
    if (value === null || (record(raw.fieldErrors) && Object.hasOwn(raw.fieldErrors,key))) {
      fieldErrors[key] = unavailable
      return null
    }
    return value
  }
  const kind = raw.cpuArchKind === 'device' || raw.cpuArchKind === 'process' ? raw.cpuArchKind : null
  const appDataDir = field('appDataDir', plain(raw.appDataDir, 32768))
  const v = raw.volume
  let volume: VolumeInfo | null = null
  if (record(v) && appDataDir) {
    const mountPoint = plain(v.mountPoint,32768)
    // Numbers without an identified volume should not be attributed to the data directory.
    if (mountPoint) {
      const totalBytes = bytes(v.totalBytes), available = bytes(v.availableBytes)
      const availableBytes = available !== null && totalBytes !== null && available > totalBytes ? null : available
      volume = { mountPoint, totalBytes, availableBytes }
      if (totalBytes === null || availableBytes === null) fieldErrors.volume = unavailable
    }
  }
  return {
    runtime: raw.runtime, appVersion: field('appVersion',plain(raw.appVersion,128)),
    osVersion: field('osVersion',plain(raw.osVersion,256)),
    cpuArch: field('cpuArch',kind ? plain(raw.cpuArch,128) : null), cpuArchKind: kind,
    totalMemoryBytes: field('totalMemoryBytes',bytes(raw.totalMemoryBytes)),
    appDataDir, volume: field('volume',volume), fieldErrors,
  }
}

// No hardware probes, UA sniffing or StorageManager calls in a normal browser.
export function webSystemInfo(appVersion: string): SystemInfo {
  return { appVersion, runtime:'web', osVersion:null, cpuArch:null, cpuArchKind:null,
    totalMemoryBytes:null, appDataDir:null, volume:null, fieldErrors:{} }
}

export function formatBytes(value: number | null): string {
  if (bytes(value) === null || value === null) return unavailable
  if (value === 0) return '0 GiB'
  const isTiB = value >= 1024 ** 4
  const n = value / 1024 ** (isTiB ? 4 : 3)
  const label = isTiB ? 'TiB' : 'GiB'
  return (n < .1 ? '< 0.1' : n.toFixed(1)) + ' ' + label
}

// The bar is the share NOT available to the caller (which may include quota).
// Never label it as ORBIT space use or an IndexedDB limit.
export function usedPercent(v: VolumeInfo | null): number | null {
  if (!v?.mountPoint) return null
  const total = bytes(v.totalBytes), avail = bytes(v.availableBytes)
  return total === null || avail === null || total === 0 || avail > total
    ? null : (total - avail) / total * 100
}
