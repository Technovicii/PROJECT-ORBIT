declare module 'qrcode/lib/core/qrcode.js' {
  type Level = 'L' | 'M' | 'Q' | 'H'
  const encoder: {
    create(segments: { mode: 'byte'; data: Uint8Array }[], options: { errorCorrectionLevel: Level }): {
      modules: { size: number; data: Uint8Array; reservedBit: Uint8Array }
    }
  }
  export default encoder
}
