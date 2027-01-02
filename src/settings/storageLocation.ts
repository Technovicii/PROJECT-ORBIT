// Only the native picker/default resolver mints a target capability. No IPC
// accepts a path, directory name, mode, command line or shell arguments.
import { invoke, isTauri } from '@tauri-apps/api/core'
import type { VolumeInfo } from './systemInfo.ts'

type NativeState = 'unset' | 'ready' | 'unavailable' | 'unverified'
type Mode = 'default' | 'custom'
export interface StorageStatus {
  state: NativeState; mode: Mode | null; path: string | null; defaultPath: string | null
  volume: VolumeInfo | null; errorCode: string | null; canRestorePrevious: boolean
  checkedAt: number; writeVerified: boolean
}
export interface StoragePreview {
  token: string; mode: Mode; path: string; currentPath: string | null
  volume: VolumeInfo | null; reusable: boolean
}
export type PreviewSource = 'custom' | 'default' | 'previous'
export const directoryLayout = [
  ['database', '预留数据库'], ['library', '资料附件'], ['canvas', '画布资源'],
  ['backups', '预留备份'], ['cache', '缓存'], ['logs', '日志'], ['temp', '临时文件'],
] as const
const messages: Record<string, string> = {
  UNSAFE_PATH:'无法安全使用此路径。请选择本地普通文件夹，避开目录联接或符号链接。',
  PROTECTED_PATH:'系统、应用安装或工程目录不能作为数据位置。请选择其他文件夹。',
  REMOTE_VOLUME:'当前仅支持本地磁盘，请勿选择网络共享或映射的网络盘。',
  VOLUME_UNAVAILABLE:'无法验证目标磁盘。请重新连接原磁盘，再重试或重新选择位置。',
  NOT_FOUND:'找不到原目录。请确认磁盘已连接、目录未改名，然后重试或重新选择。',
  VOLUME_CHANGED:'目标卷与原选择不同。已停止操作，请核对磁盘后重新选择。',
  IDENTITY_MISMATCH:'目录身份与记录不符。未接管该位置，请重新选择原目录。',
  IDENTITY_UNAVAILABLE:'无法确认目录身份。请检查权限或选择其他可验证的位置。',
  FOREIGN_DIRECTORY:'目标目录不是空目录，也没有可用的 ORBIT 归属标记。请另选位置。',
  UNSUPPORTED_MARKER:'目录标记版本不兼容。请保留原目录并另选位置。',
  INVALID_MARKER:'目录归属标记无效。请保留原文件，不要覆盖标记，改选其他位置。',
  STRUCTURE_CONFLICT:'所需目录与现有文件或目录结构冲突。未覆盖已有内容，请另选位置。',
  INCOMPLETE:'目录初始化尚未完成。请重新选择该位置，预览并确认后安全重试。',
  ACCESS_DENIED:'访问被拒绝。请检查当前账户的目录权限，或另选可写位置。',
  READ_ONLY:'目标磁盘或目录为只读。请另选可写位置。',
  DISK_FULL:'目标位置空间不足。请释放空间后重试，或另选磁盘。',
  IO_ERROR:'读写未完成。请检查磁盘连接、可用空间与文件占用后重试。',
  PROBE_CLEANUP_FAILED:'未能清理本次检测的临时文件，不能确认可用。请检查权限或文件占用后重试。',
  PROBE_FAILED:'未通过临时文件写入和读回检测。请检查目标磁盘后重试。',
  CONFIG_CORRUPT:'配置损坏。可恢复上次有效配置或重新选择位置；原文件会保留。',
  CONFIG_VERSION:'此配置版本不受支持。请先核对应用版本，不要覆盖原配置。',
  CONFIG_CHANGED:'配置已被其他窗口更改。请重新读取状态并确认位置。',
  CONFIG_UNAVAILABLE:'无法读取配置。请检查磁盘或访问权限后重试。',
  CONFIG_SAVE_FAILED:'未能保存新配置。请检查空间、权限或文件占用后重试。',
  CONFIG_READBACK_FAILED:'新配置的读回确认未完成。请重新读取状态、核对当前磁盘位置，不要重复移动文件。',
  CONFIG_TOO_LARGE:'配置文件超过安全大小上限。原文件未覆盖，请保留并在本地检查。',
  BACKUP_CONFLICT:'上一份配置的备份异常或不兼容。已保留原件，请核对配置后再试。',
  BACKUP_UNAVAILABLE:'上次有效配置不可用。请重新选择位置。',
  TOKEN_EXPIRED:'本次选择已失效。请重新选择位置并确认。',
  TARGET_CHANGED:'目标已变化。请核对磁盘后重新选择位置。',
  BUSY:'另一项操作正在进行，请稍后重试。',
  PICK_FAILED:'未能打开文件夹选择器，请重试。',
  OPEN_FAILED:'未能打开文件夹。请重新检测位置，或手动复制路径。',
  NOT_CONFIGURED:'尚未配置数据目录，请先选择位置。',
  READ_FAILED:'未能确认当前目录，请检查磁盘连接后重试。',
  UNSUPPORTED_PLATFORM:'当前桌面平台不支持本地数据目录管理。',
  UNTRUSTED_WINDOW:'当前窗口没有管理目录的权限。请返回 ORBIT 主窗口。',
}
const fallback = '无法完成此操作。请检查磁盘是否连接、空间与权限是否可用，然后重试。'
export class StorageFailure extends Error {
  constructor(code:unknown) { super(storageMessage(code)); this.name = 'StorageFailure' }
}
export function storageMessage(code: unknown): string {
  return typeof code === 'string' && Object.hasOwn(messages, code) ? messages[code] : fallback
}
function invalid():never { throw new Error('invalid storage payload') }
const obj = (v:unknown): v is Record<string,unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
function str(v:unknown,max=32768):string | null {
  if (typeof v !== 'string' || v.length > max || !v.trim()) return null
  for (let i=0;i<v.length;i++) if (v.charCodeAt(i)<32 || v.charCodeAt(i)===127) return null
  return v
}
const num = (v:unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v>=0 ? v : null
const mode = (v:unknown): Mode | null => v === 'custom' || v === 'default' ? v : null
function volume(v:unknown):VolumeInfo|null {
  if (!obj(v)) return null
  const mountPoint = str(v.mountPoint)
  if (!mountPoint) return null
  const totalBytes=num(v.totalBytes), available=num(v.availableBytes)
  return {mountPoint, totalBytes, availableBytes:totalBytes!==null && available!==null && available>totalBytes ? null : available}
}
export function parseStorageStatus(v:unknown):StorageStatus {
  if (!obj(v)) return invalid()
  const {state} = v, selectedMode = mode(v.mode), path=str(v.path), checkedAt=num(v.checkedAt)
  if (state!=='unset' && state!=='unavailable' && state!=='unverified' && state!=='ready') return invalid()
  if (checkedAt===null || !Number.isFinite(new Date(checkedAt).getTime())
    || typeof v.writeVerified!=='boolean' || typeof v.canRestorePrevious!=='boolean'
    || (state==='ready' && (!path || !selectedMode))
    || (state==='unset' && (v.path != null || v.mode != null))) return invalid()
  return {state,mode:selectedMode,path,defaultPath:str(v.defaultPath),volume:path ? volume(v.volume) : null,
    checkedAt,writeVerified:state==='ready' && v.writeVerified,canRestorePrevious:v.canRestorePrevious,
    errorCode:typeof v.errorCode==='string' && /^[A-Z0-9_]{1,64}$/.test(v.errorCode) ? v.errorCode : null}
}
export function parseStoragePreview(v:unknown):StoragePreview {
  if (!obj(v)) return invalid()
  const selectedMode=mode(v.mode), path=str(v.path), token=str(v.token,512)
  if (!selectedMode || !path || !token || typeof v.reusable!=='boolean') return invalid()
  return {mode:selectedMode,path,token,currentPath:str(v.currentPath),volume:volume(v.volume),reusable:v.reusable}
}

export const storageDesktop = () => isTauri()
type Command = 'get_storage_status' | 'pick_storage_parent' | 'preview_default_storage' |
  'preview_previous_storage' | 'apply_storage_location' | 'verify_storage_location' | 'open_storage_location' | 'cancel_storage_preview'
async function call(cmd:Command,args?:{token:string}):Promise<unknown> {
  if (!storageDesktop()) throw new StorageFailure('UNSUPPORTED_PLATFORM')
  try { return await invoke<unknown>(cmd,args) }
  catch(e) { throw new StorageFailure(e) }
}
// A page can be unmounted while a save is completing. On a fresh visit, read
// AFTER the pending native mutation settles; never expose its result to the new visit.
let mutation: Promise<unknown> | null = null
function mutate(cmd:'apply_storage_location'|'verify_storage_location',args?:{token:string}):Promise<StorageStatus> {
  if (mutation) return Promise.reject(new StorageFailure('BUSY'))
  const pending=call(cmd,args).then(parseStorageStatus)
  mutation=pending
  const release=()=>{if (mutation===pending) mutation=null}
  void pending.then(release,release)
  return pending
}
export async function readStorageStatus():Promise<StorageStatus> {
  if (mutation) await mutation.catch(()=>undefined)
  const status=parseStorageStatus(await call('get_storage_status'))
  // This command only reads: never present it as a write test even if a bridge returns a stale flag.
  return {...status,writeVerified:false}
}
export async function previewStorage(source:PreviewSource):Promise<StoragePreview|null> {
  const raw=await call(source==='custom'?'pick_storage_parent':source==='default'?'preview_default_storage':'preview_previous_storage')
  if (source==='custom' && raw===null) return null
  try { return parseStoragePreview(raw) }
  catch(e) {
    // If other preview fields are malformed, never keep a recognisable ticket.
    if (obj(raw)) {
      const token=str(raw.token,512)
      if(token) void cancelStoragePreview(token)
    }
    throw e
  }
}
export async function cancelStoragePreview(token:string):Promise<void> {
  // Native revocation matches this exact token and the window identity. It
  // cannot affect newer selections. Drop the local ticket even if IPC fails;
  // the native short expiry and next preview also invalidate it.
  try { await call('cancel_storage_preview',{token}) } catch { /* no private diagnostics */ }
}
export const applyStorage = (token:string) => mutate('apply_storage_location',{token})
export const verifyStorage = () => mutate('verify_storage_location')
export const openStorage = async () => { await call('open_storage_location') }
