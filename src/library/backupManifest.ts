import { catalogKey, DEFAULT_SECTIONS, type LogicalEntry, type LibrarySection } from './libraryCatalog'
import { inspectFile } from './filePolicy'
import { BACKUP_LIMITS as L, STREAM_BACKUP_LIMITS, requireBackup } from './backupTypes'

export type ManifestFile = LogicalEntry & { path: string, sha256: string }
export type BackupManifest<V extends 1 | 2 = 1> = {
  formatVersion: V, appVersion: string, exportedAt: string,
  sections: LibrarySection[], files: ManifestFile[],
}

const idPattern = /^[a-f0-9]{32}$/u
const fileKeys = ['id', 'name', 'displayName', 'type', 'size', 'importedAt', 'sectionId', 'tags', 'path', 'sha256']

function fields(value: unknown, keys: string[]): asserts value is Record<string, unknown> {
  requireBackup(typeof value === 'object' && value !== null && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)),
  '备份清单有缺失、未知或不正确的字段。')
}
function id(value: unknown): asserts value is string {
  requireBackup(typeof value === 'string' && value.length === 32 && idPattern.test(value), '备份清单中存在无效编号。')
}
function text(value: unknown): asserts value is string {
  requireBackup(typeof value === 'string' && value.length <= L.manifestBytes && value.trim() !== '',
    '备份清单中的文本字段无效。')
}
function timestamp(value: unknown): asserts value is number {
  requireBackup(typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    && !Number.isNaN(new Date(value).getTime()), '备份清单中的导入时间无效。')
}

/** Validate both read and written manifests using identical V1 rules. Never repair by dropping records. */
export function validateManifest(raw: unknown): BackupManifest {
  return validateVersion(raw, 1)
}

/** V2 carries the same strict logical fields as V1, but is explicitly versioned for larger totals. */
export function validateStreamManifest(raw: unknown): BackupManifest<1 | 2> {
  const version = typeof raw === 'object' && raw !== null && 'formatVersion' in raw ? raw.formatVersion : undefined
  requireBackup(version === 1 || version === 2, '不支持此备份格式版本；仅支持 V1 和 V2。')
  return validateVersion(raw, version)
}

function validateVersion<V extends 1 | 2>(raw: unknown, version: V): BackupManifest<V> {
  fields(raw, ['formatVersion', 'appVersion', 'exportedAt', 'sections', 'files'])
  requireBackup(raw.formatVersion === version, '不支持此备份格式版本；仅支持 V1。')
  const limits = version === 1 ? L : STREAM_BACKUP_LIMITS
  // Bound cumulative string content before serializing user-edited metadata.
  let remaining = limits.manifestBytes
  function budget(value: unknown): asserts value is string {
    text(value)
    remaining -= Math.max(1, value.length)
    requireBackup(remaining >= 0, '备份清单超过 2 MiB。')
  }
  budget(raw.appVersion)
  const date = typeof raw.exportedAt === 'string' ? new Date(raw.exportedAt) : null
  requireBackup(date && !Number.isNaN(date.getTime()) && date.toISOString() === raw.exportedAt,
    '备份清单中的导出时间无效。')
  requireBackup(Array.isArray(raw.sections) && raw.sections.length <= L.sections
    && Array.isArray(raw.files) && raw.files.length <= L.files, '备份清单列表无效，或资料、板块数量超限。')
  const sectionIds = new Set(DEFAULT_SECTIONS.map(s => s.id))
  const names = new Set([...DEFAULT_SECTIONS.map(s => s.name), '全部资料', '未分类'].map(catalogKey))
  const sections: LibrarySection[] = raw.sections.map((s: unknown) => {
    fields(s, ['id', 'name'])
    id(s.id)
    budget(s.name)
    const key = catalogKey(s.name)
    requireBackup(s.name === s.name.trim() && key && !names.has(key) && !sectionIds.has(s.id),
      '板块的编号或名称无效、重复或与内置板块冲突。')
    names.add(key)
    sectionIds.add(s.id)
    return { id: s.id, name: s.name }
  })
  const ids = new Set(sectionIds)
  let total = 0
  const files: ManifestFile[] = raw.files.map((f: unknown) => {
    fields(f, fileKeys)
    id(f.id)
    requireBackup(!ids.has(f.id), '备份含有重复的资料或板块编号。')
    ids.add(f.id)
    budget(f.name)
    budget(f.displayName)
    budget(f.type)
    timestamp(f.importedAt)
    requireBackup(typeof f.size === 'number' && Number.isSafeInteger(f.size) && f.size > 0 && f.size <= L.fileBytes,
      '资料大小无效或超过单文件 100 MiB 上限。')
    requireBackup(!inspectFile({ name: f.name, type: f.type, size: f.size }).error, '备份中的文件名或 MIME 类型不符合资料库导入规则。')
    total += f.size
    requireBackup(total <= limits.totalBytes, version === 1 ? '备份原件总大小超过 128 MiB。' : '备份原件总大小超过 1 GiB。')
    const sectionId = f.sectionId
    requireBackup(sectionId === null || (typeof sectionId === 'string' && sectionIds.has(sectionId)), '资料引用了不存在的板块。')
    requireBackup(Array.isArray(f.tags), '资料标签必须是字符串列表。')
    const tagKeys = new Set<string>()
    const tags = f.tags.map((tag: unknown) => {
      budget(tag)
      const key = catalogKey(tag)
      requireBackup(key && tag.trim() === tag && !tagKeys.has(key), '资料标签无效或重复。')
      tagKeys.add(key)
      return tag
    })
    requireBackup(f.path === 'files/' + f.id, '原件路径与资料编号不一致。')
    requireBackup(typeof f.sha256 === 'string' && f.sha256.length === 64 && /^[a-f0-9]{64}$/u.test(f.sha256),
      '原件 SHA-256 校验值无效。')
    return { id: f.id, name: f.name, displayName: f.displayName, type: f.type, size: f.size,
      importedAt: f.importedAt, sectionId, tags, path: f.path, sha256: f.sha256 }
  })
  return { formatVersion: version, appVersion: raw.appVersion, exportedAt: date.toISOString(), sections, files }
}
