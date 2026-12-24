export const maxFileMiB = 100
export const supportedFiles = 'PDF、图片、Office 文档、文本和 ZIP'

const types: Record<string, string> = {
  pdf: 'application/pdf',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  webp: 'image/webp', bmp: 'image/bmp', avif: 'image/avif', heic: 'image/heic',
  doc: 'application/msword', xls: 'application/vnd.ms-excel', ppt: 'application/vnd.ms-powerpoint',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', zip: 'application/zip',
}

export const acceptedFiles = Object.keys(types).map(ext => '.' + ext).join(',')

export function inspectFile(file: Pick<File, 'name' | 'size' | 'type'>) {
  const extension = /\.(\w+)$/u.exec(file.name)?.[1].toLowerCase()
  const expected = extension && Object.hasOwn(types, extension) ? types[extension] : undefined
  const type = file.type || expected || 'application/octet-stream'
  let error = ''
  if (!expected) error = '暂不支持此文件格式'
  else if (file.size === 0) error = '不能导入空文件'
  else if (file.size > maxFileMiB * 1024 ** 2) error = `单个文件不能超过 ${maxFileMiB} MiB`
  else if (file.type && type !== expected && type !== 'application/octet-stream'
    && !(extension === 'zip' && type === 'application/x-zip-compressed')
    && !(extension === 'csv' && type === 'application/vnd.ms-excel')
    && !(extension === 'md' && type === 'text/plain')) {
    error = '文件类型与扩展名不符'
  }
  return { name: file.name, type, size: file.size, error }
}

export function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KiB`
  return `${(bytes / 1024 ** 2).toFixed(1)} MiB`
}
