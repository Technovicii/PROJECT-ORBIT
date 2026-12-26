import jsQR from 'jsqr'

self.onmessage = (event: MessageEvent<{data: Uint8ClampedArray; width:number; height:number}>) => {
  const { data, width, height } = event.data
  try {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
        width > 1600 || height > 1600 || data.length !== width*height*4) throw new Error()
    const result = jsQR(data, width, height, { inversionAttempts:'attemptBoth' })
    self.postMessage({ ok: true, value: result?.data ?? null })
  } catch { self.postMessage({ ok:false }) }
}
