// Synthetic, tiny interoperability samples produced outside the application's encoder.
import { createHash } from 'node:crypto'
import { Uint8ArrayReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js'

export const fixtureId = '0123456789abcdef0123456789abcdef'
export const fixturePath = 'files/' + fixtureId
const bytes = Buffer.from('synthetic fixture')
export function manifest() {
  return { formatVersion: 1, appVersion: '0.0.3', exportedAt: '2026-01-02T03:04:05.000Z',
    sections: [], files: [{ id: fixtureId, name: 'fixture.txt', displayName: '虚构样本', size: bytes.length,
      type: 'text/plain', importedAt: 1700000000000, sectionId: null, tags: ['示例'], path: fixturePath,
      sha256: createHash('sha256').update(bytes).digest('hex') }] }
}

export async function fixture({ data = manifest(), manifestText, files = [[fixturePath, bytes]], level = 0 } = {}) {
  const writer = new ZipWriter(new Uint8ArrayWriter(), { level, useWebWorkers: false, dataDescriptor: false })
  for (const [name, value] of [['manifest.json', manifestText ?? JSON.stringify(data)], ...files]) {
    await writer.add(name, new Uint8ArrayReader(Buffer.from(value)))
  }
  return Buffer.from(await writer.close())
}

// Build a duplicate fixture by renaming a same-length synthetic entry in both ZIP headers.
// Standard writers themselves appropriately refuse to create duplicate paths.
export function duplicatePath(zip, from, to) {
  const result = Buffer.from(zip)
  let count = 0
  if (from.length !== to.length) throw new Error('Fixture path lengths must match')
  for (let i = result.indexOf(from); i !== -1; i = result.indexOf(from, i + to.length)) {
    result.write(to, i); count++
  }
  if (count !== 2) throw new Error('Expected exactly two filename headers')
  return result
}

// A tiny inconsistent fixture: central AND local metadata agree, actual bytes do not.
// Use only 18 expanded bytes to exercise the stream-size guard without a large/hostile sample.
export async function inconsistentSize(version = 1) {
  const data = manifest(); data.formatVersion = version
  const zip = await fixture({ data, level: 6, files: [[fixturePath, 'synthetic fixture!']] })
  const end = zip.length - 22
  let central = zip.readUInt32LE(end + 16)
  for (let i = 0; i < zip.readUInt16LE(end + 10); i++) {
    const n = zip.readUInt16LE(central + 28), extra = zip.readUInt16LE(central + 30), comment = zip.readUInt16LE(central + 32)
    if (zip.subarray(central + 46, central + 46 + n).toString() === fixturePath) {
      const local = zip.readUInt32LE(central + 42)
      zip.writeUInt32LE(17, central + 24)
      zip.writeUInt32LE(17, local + 22)
      return zip
    }
    central += 46 + n + extra + comment
  }
  throw new Error('Test fixture member not found')
}
