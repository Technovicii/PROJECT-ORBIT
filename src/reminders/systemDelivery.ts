// 可见页面持有同一个共享锁。仅当没有可见页面时，后台页面才能取得独占锁。
// 若浏览器无法可靠判断其他页面的可见性，只使用应用内提醒。
const presence = 'orbit.workspace.reminders.visible.v1'
const prefKey = 'orbit.reminders.system.v1'

export type NotificationPrefs = { enabled: boolean; hideTitle: boolean }
const defaults: NotificationPrefs = { enabled: false, hideTitle: true }

export function readPrefs(): NotificationPrefs {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(prefKey) || 'null')
    if (typeof raw !== 'object' || !raw) return defaults
    return { enabled: 'enabled' in raw && raw.enabled === true,
      hideTitle: !('hideTitle' in raw && raw.hideTitle === false) }
  } catch { return defaults }
}

export function savePrefs(prefs: NotificationPrefs) {
  try { localStorage.setItem(prefKey, JSON.stringify(prefs)) } catch { /* session only */ }
}
export function systemPermission(): NotificationPermission | 'unsupported' {
  try {
    return window.isSecureContext && typeof Notification === 'function' &&
      typeof Notification.requestPermission === 'function' ? Notification.permission : 'unsupported'
  } catch { return 'unsupported' }
}

export function presenceLocks(): LockManager | undefined {
  try { return navigator.locks } catch { return undefined }
}

export function trackVisibility() {
  let release: (() => void) | undefined
  let cancelled: AbortController | undefined
  function leave() {
    cancelled?.abort()
    cancelled = undefined
    release?.()
    release = undefined
  }
  function update() {
    if (document.hidden) return leave()
    const manager = presenceLocks()
    if (!manager || cancelled) return
    const ctl = new AbortController()
    cancelled = ctl
    try {
      void manager.request(presence, { mode: 'shared', signal: ctl.signal }, async () => {
        if (!ctl.signal.aborted && !document.hidden) await new Promise<void>(resolve => { release = resolve })
      }).catch(() => { /* No Web Locks: retain in-app delivery. */ })
    } catch { /* Restricted embed or a disabled browser capability. */ }
  }
  update()
  document.addEventListener('visibilitychange', update)
  window.addEventListener('pagehide', leave)
  window.addEventListener('pageshow', update)
  return () => {
    leave()
    document.removeEventListener('visibilitychange', update)
    window.removeEventListener('pagehide', leave)
    window.removeEventListener('pageshow', update)
  }
}
export async function ifAllHidden(work: () => Promise<void>) {
  const manager = presenceLocks()
  if (!document.hidden || !manager) return
  let entered = false
  try {
    await manager.request(presence, { mode: 'exclusive', ifAvailable: true }, async lock => {
      if (lock && document.hidden) { entered = true; await work() }
    })
  } catch (reason) {
    // A rejected browser lock must not masquerade as a fatal database error
    // or clear the inbox. Real storage failures from inside work still surface.
    if (entered) throw reason
  }
}
