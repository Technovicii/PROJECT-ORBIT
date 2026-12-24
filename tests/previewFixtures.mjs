// Synthetic test resources: two vector-only pages; no fonts, scripts or links required for a valid PDF.
import { readFileSync } from 'node:fs'
import { Uint8ArrayReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js'
export function twoPagePdf() {
  const pages = ['/Type /Catalog /Pages 2 0 R','/Type /Pages /Kids [3 0 R 4 0 R] /Count 2',
    ...[5,6].map(s=>'/Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << >> /Contents '+s+' 0 R')]
  const objects=pages.map(s=>'<< '+s+' >>')
  for (const color of ['1 0 0','0 0 1']) {
    const contents=color+' rg 0 0 200 200 re f\n'
    objects.push('<< /Length '+contents.length+' >>\nstream\n'+contents+'endstream')
  }
  let bytes='%PDF-1.4\n', offsets=[]
  for (const [i,obj] of objects.entries()) {offsets.push(bytes.length);bytes+=(i+1)+' 0 obj\n'+obj+'\nendobj\n'}
  const start=bytes.length
  return Buffer.from(bytes+'xref\n0 7\n0000000000 65535 f \n'+offsets.map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n'+start+'\n%%EOF\n')
}
// Existing digital silence from a channel-check recording: 640 unsigned PCM samples all equal 128.
// MP3 re-encodes the same silence. Videos are 24×24 solid-colour frames with *no* audio stream.
const bytes=JSON.parse(readFileSync(new URL('./previewMedia.json',import.meta.url),'utf8'))
export const media=Object.fromEntries(Object.entries(bytes).map(([ext,s])=>[ext,Buffer.from(s,'base64')]))
export async function zipFixture(files) {
  const writer=new ZipWriter(new Uint8ArrayWriter(), {level:0,useWebWorkers:false,dataDescriptor:false,extendedTimestamp:false,zip64:false})
  for (const [name,content] of files) {
    if (typeof content==='undefined') await writer.add(name,undefined,{directory:true})
    else await writer.add(name,new Uint8ArrayReader(Buffer.from(content)))
  }
  return Buffer.from(await writer.close())
}

// A two-character synthetic PDF document, no third-party font: two Type3 glyphs (中, 文)
// on page 1, the same shapes as a grayscale image XObject ("scan") on page 2.
export const glyphs=[
  ['0001000','0001000','1111111','1001001','1001001','1111111','0001000','0001000','0001000'],
  ['0010000','0001000','1111111','0100010','0010100','0001000','0010100','0100010','1000001'],
]
export function chineseScanPdf() {
  const stream=(bytes,dict='')=>Buffer.concat([Buffer.from('<< '+dict+' /Length '+bytes.length+' >>\nstream\n'),bytes,Buffer.from('\nendstream')])
  const vector=g=>stream(Buffer.from('800 0 0 0 700 900 d1\n'+g.flatMap((line,row)=>[...line].flatMap((on,col)=>on==='1'?[col*100+' '+((8-row)*100)+' 100 100 re f']:[])).join('\n')))
  const cmap=['/CIDInit /ProcSet findresource begin 12 dict begin begincmap','/CIDSystemInfo << /Registry (Synthetic) /Ordering (Chinese) /Supplement 0 >> def','/CMapName /Test def /CMapType 2 def','1 begincodespacerange <00> <FF> endcodespacerange','2 beginbfchar <01> <4E2D> <02> <6587> endbfchar','endcmap CMapName currentdict /CMap defineresource pop end end'].join('\n')
  const o=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 170 110] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 170 110] /Resources << /XObject << /Im0 10 0 R >> >> /Contents 7 0 R >>',
    '<< /Type /Font /Subtype /Type3 /FontBBox [0 0 700 900] /FontMatrix [.001 0 0 .001 0 0] /CharProcs << /zhong 8 0 R /wen 9 0 R >> /Encoding << /Type /Encoding /Differences [1 /zhong /wen] >> /FirstChar 1 /LastChar 2 /Widths [800 800] /Resources << >> /ToUnicode 11 0 R >>',
    stream(Buffer.from('BT /F1 100 Tf 10 10 Td <0102> Tj ET')),stream(Buffer.from('q 150 0 0 90 10 10 cm /Im0 Do Q')),
    vector(glyphs[0]),vector(glyphs[1]),stream(Buffer.from(glyphs[0].flatMap((l,r)=>[...(l+'0'+glyphs[1][r])].map(c=>c==='1'?0:255))),' /Type /XObject /Subtype /Image /Width 15 /Height 9 /ColorSpace /DeviceGray /BitsPerComponent 8 /Interpolate false'),
    stream(Buffer.from(cmap))]
  const header=Buffer.from('%PDF-1.4\n'),parts=[header],positions=[]
  let end=header.length
  for(let i=0;i<o.length;i++){positions.push(end);const data=Buffer.concat([Buffer.from((i+1)+' 0 obj\n'),Buffer.from(o[i]),Buffer.from('\nendobj\n')]);parts.push(data);end+=data.length}
  parts.push(Buffer.from('xref\n0 '+(o.length+1)+'\n0000000000 65535 f \n'+positions.map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+'trailer << /Size '+(o.length+1)+' /Root 1 0 R >>\nstartxref\n'+end+'\n%%EOF\n'))
  return Buffer.concat(parts)
}
