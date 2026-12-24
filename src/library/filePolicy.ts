export const maxFileMiB = 100
export const supportedFiles = 'PDF、图片、Office 文档、文本/代码、音视频和 ZIP'

// The first MIME is the fallback when the platform provides no type.
const types: Record<string, string[]> = {
  pdf: ['application/pdf'],
  png: ['image/png'], jpg: ['image/jpeg'], jpeg: ['image/jpeg'], gif: ['image/gif'],
  webp: ['image/webp'], bmp: ['image/bmp'], avif: ['image/avif'], heic: ['image/heic'],
  doc: ['application/msword'], xls: ['application/vnd.ms-excel'], ppt: ['application/vnd.ms-powerpoint'],
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  pptx: ['application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  txt: ['text/plain'], md: ['text/markdown', 'text/plain'], csv: ['text/csv', 'application/vnd.ms-excel'], zip: ['application/zip', 'application/x-zip-compressed'],
  // Source files are inert data, never an executable viewer.
  json: ['application/json', 'text/json', 'text/plain'],
  js: ['text/javascript', 'application/javascript', 'text/plain'],
  mjs: ['text/javascript', 'application/javascript', 'text/plain'],
  cjs: ['text/javascript', 'application/javascript', 'text/plain'],
  jsx: ['text/plain', 'text/jsx', 'text/javascript'],
  ts: ['text/plain', 'text/typescript', 'application/typescript'],
  tsx: ['text/plain', 'text/tsx', 'text/typescript'],
  css: ['text/css', 'text/plain'], py: ['text/plain', 'text/x-python', 'application/x-python-code'],
  c: ['text/plain', 'text/x-c', 'text/x-csrc'], cpp: ['text/plain', 'text/x-c++src', 'text/x-c++'],
  h: ['text/plain', 'text/x-c', 'text/x-chdr'], hpp: ['text/plain', 'text/x-c++hdr', 'text/x-c++'],
  java: ['text/plain', 'text/x-java-source', 'text/x-java'], go: ['text/plain', 'text/x-go'],
  rs: ['text/plain', 'text/x-rust'], sh: ['text/plain', 'application/x-sh', 'text/x-shellscript'],
  yaml: ['text/plain', 'application/yaml', 'application/x-yaml', 'text/yaml'],
  yml: ['text/plain', 'application/yaml', 'application/x-yaml', 'text/yaml'],
  mp3: ['audio/mpeg', 'audio/mp3'], wav: ['audio/wav', 'audio/x-wav', 'audio/wave', 'audio/vnd.wave'],
  mp4: ['video/mp4'], webm: ['video/webm'],
}
export function acceptedMimeForExtension(ext: string, mime: string): boolean {
  return Object.hasOwn(types, ext) && (!mime || mime === 'application/octet-stream' || types[ext].includes(mime))
}

export const acceptedFiles = Object.keys(types).map(ext => '.' + ext).join(', ')

export function inspectFile(file: Pick<File, 'name' | 'size' | 'type'>) {
  const extension = /\.(\w+)$/u.exec(file.name)?.[1].toLowerCase() ?? ''
  const expected = Object.hasOwn(types, extension) ? types[extension][0] : undefined
  const type = file.type || expected || 'application/octet-stream'
  let error = ''
  if (!expected) error = '暂不支持此文件格式'
  else if (file.size === 0) error = '不能导入空文件'
  else if (file.size > maxFileMiB * 1024 ** 2) error = `单个文件不能超过 ${maxFileMiB} MiB`
  else if (!acceptedMimeForExtension(extension, file.type)) {
    error = '文件类型与扩展名不符'
  }
  return { name: file.name, type, size: file.size, error }
}

export function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KiB`
  return `${(bytes / 1024 ** 2).toFixed(1)} MiB`
}
