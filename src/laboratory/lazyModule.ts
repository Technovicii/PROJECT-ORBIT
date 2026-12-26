// Vite records a stylesheet preload as seen before it resolves. After a transient
// CSS failure, simply re-importing may therefore present an unstyled but "ready"
// tool. Retry only the exact local stylesheet the bundler already placed in head.
function failedLocalStyle(error: unknown) {
  const message = error instanceof Error ? error.message : ''
  const prefix = 'Unable to preload CSS for '
  if (!message.startsWith(prefix)) return
  try {
    const url = new URL(message.slice(prefix.length), document.baseURI)
    if (url.origin !== location.origin || !url.pathname.endsWith('.css')) return
    return [...document.head.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].find(link =>
      link.href === url.href && link.sheet === null)?.href
  } catch { return }
}
async function restoreStyle(href: string) {
  const old = [...document.head.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].find(link => link.href === href)
  if (!old || old.sheet) return
  await new Promise<void>((resolve, reject) => {
    const next = old.cloneNode() as HTMLLinkElement
    next.onload = () => resolve()
    next.onerror = () => reject(new Error('Unable to preload CSS for '+href))
    old.replaceWith(next)
  })
}
export function localModule<T>(importer: () => Promise<T>) {
  let missingStyle: string | undefined, inFlight: Promise<T> | undefined
  return () => {
    if (inFlight) return inFlight
    const load = async () => {
      try {
        if (missingStyle) await restoreStyle(missingStyle)
        const result = await importer()
        missingStyle = undefined
        return result
      } catch (error) {
        missingStyle = failedLocalStyle(error)
        throw error
      }
    }
    inFlight = load().finally(() => { inFlight = undefined })
    return inFlight
  }
}
