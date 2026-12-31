import { invoke, isTauri } from '@tauri-apps/api/core'
import manifest from '../../package.json' with { type: 'json' }
import { parseDesktopInfo, webSystemInfo, type SystemInfo } from './systemInfo.ts'

// A single narrow, parameter-free native command. This file does not execute it
// at import time. Version of the web distribution comes from its build manifest.
export async function readSystemInfo(): Promise<SystemInfo> {
  if (!isTauri()) return webSystemInfo(manifest.version)
  let payload: unknown
  try {
    payload = await invoke<unknown>('get_system_info')
  } catch {
    // A native transport/OS exception can contain an account or filesystem path.
    // Do not let its message, cause, or the response escape into logs / views.
    throw new Error('未能读取系统信息，请重试。')
  }
  return parseDesktopInfo(payload)
}
