// 仅用于验证字节往返的合成样本。DOCX 只包含最小文档结构与一行 ORBIT。
const docx = Buffer.from(`
UEsDBBQAAAAIALhumF1hey9DkAAAAPIAAAALAAAAX3JlbHMvLnJlbHOMzzEOAiEQBdCrkDnAzmphYYDKZluzFyAw
uxCBIYBxvb2NxWosbH9+3s+XV4qmB87Nh9LElmJuCnzv5YzYrKdk2sCF8pbiwjWZ3gauKxZjb2YlPI7jCeveAC33
ppicgjq5A4j5Wegfm5clWLqwvSfK/cfEVwPEbOpKXcGDq0P3joctRUAt8eOifgEAAP//AwBQSwMEFAAAAAgAuG6Y
XYttOFV+AAAAlwAAABEAAAB3b3JkL2RvY3VtZW50LnhtbETOMQ7CMAwF0KugHqCuGBiikIGNCQlxgZCEtlIcR7ZR
yu1RysDy/h/+8G0zkcIbU9HDhrmIaedhUa0GQMKS0MtINZUN84sYvcpIPEMjjpUpJJG1zJjhOE0nQL+WwdlmnhQ/
PWuHO+pu98v1YaHXLu/W3d8c/lfcFwAA//8DAFBLAwQUAAAACAC4bphddCScU8UAAAA+AQAAEwAAAFtDb250ZW50
X1R5cGVzXS54bWyUkDFOxEAMRa8STYt2vKKgQEkaoAUKLmBNnGTE2B6NvUu4PcoCW9BR+/3/vty/fVaybuMiNoTV
vd4DWFqJ0aJWko3LrI3RLWpboGJ6x4Xg9ni8g6TiJH7wvSOM/SPNeCrePW1OYlllCI2Khe7hG9xdQ8BaS07oWQXO
Mv2xHH4MsVG5MLbmajcblwBj/3Km1vJE3Ss2f0amIcCHtgkmTScm8biD//LpPOdE1/zeVpsmMsuycInXC2OW3x1w
edv4BQAA//8DAFBLAQIUABQAAAAIALhumF1hey9DkAAAAPIAAAALAAAAAAAAAAAAAAAAAAAAAABfcmVscy8ucmVs
c1BLAQIUABQAAAAIALhumF2LbThVfgAAAJcAAAARAAAAAAAAAAAAAAAAALkAAAB3b3JkL2RvY3VtZW50LnhtbFBL
AQIUABQAAAAIALhumF10JJxTxQAAAD4BAAATAAAAAAAAAAAAAAAAAGYBAABbQ29udGVudF9UeXBlc10ueG1sUEsF
BgAAAAADAAMAuQAAAFwCAAAAAA==
`, 'base64')

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
)

function blankPDF() {
  let text = '%PDF-1.4\n'
  const offsets = []
  for (const obj of [
    '/Type /Catalog /Pages 2 0 R',
    '/Type /Pages /Kids [3 0 R] /Count 1',
    '/Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << >>',
  ]) {
    offsets.push(text.length)
    text += `${offsets.length} 0 obj\n<< ${obj} >>\nendobj\n`
  }
  const start = text.length
  text += 'xref\n0 4\n0000000000 65535 f \n'
  for (const offset of offsets) text += String(offset).padStart(10, '0') + ' 00000 n \n'
  return Buffer.from(text + `trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`)
}

export const samples = [
  ['示例通知.pdf', blankPDF()],
  ['示例证书.png', png],
  ['示例讲义.docx', docx],
]
