import { useEffect, useRef, useState } from 'react'
import { watchReminders, reconcileReminders, claimReminders, type ReminderEvent, type ReminderSnapshot } from '../tasks/reminderService'
import { taskErrorMessage } from '../tasks/taskWorkspace'
import { ifAllHidden, readPrefs, systemPermission, trackVisibility, type NotificationPrefs } from './systemDelivery'

type Delivery = { events: ReminderEvent[]; system: boolean; hideTitle: boolean }
const empty: ReminderSnapshot = { events: [], nextAt: null, hasUnclaimed: false, needsSync: false }
const recheckMs = 60_000
export const hasModal = () => !!document.querySelector('dialog:modal, [aria-modal="true"]:not([hidden])')

const overlayOpen = () => hasModal() || !!document.querySelector('.theme-panel')
export function useReminderRuntime(onDelivery: (d: Delivery) => void, prefs: NotificationPrefs) {
  const [snapshot, setSnapshot] = useState(empty)
  const [observedAt, setObservedAt] = useState(() => Date.now())
  const [error, setError] = useState('')
  const [generation, setGeneration] = useState(0)
  const [modal, setModal] = useState(overlayOpen)
  const delivery = useRef(onDelivery)
  const prefsRef = useRef(prefs)
  useEffect(() => { delivery.current = onDelivery; prefsRef.current = prefs }, [onDelivery, prefs])
  useEffect(() => {
    let active = true, busy = false, queued = false, failed = false, epoch = 0
    let latest = empty
    let timer: ReturnType<typeof setTimeout> | undefined
    let stop: (() => void) | undefined
    const stopPresence = trackVisibility()
    function fail(reason: unknown) {
      if (!active) return
      failed = true
      clearTimeout(timer)
      setError(taskErrorMessage(reason))
      setSnapshot(empty)
    }
    // The durable transaction owns the one-time claim. Foreground/multi-tab
    // policy only chooses who may attempt it, never who won.
    async function drain() {
      if (!active || failed) return
      if (busy) { queued = true; return }
      busy = true
      try {
        if (latest.needsSync) { await reconcileReminders(); return }
        if (!latest.hasUnclaimed) return
        async function claim(system: boolean) {
          if (!active || (system ? !document.hidden || !prefsRef.current.enabled || systemPermission() !== 'granted' :
            document.hidden || !document.hasFocus() || overlayOpen())) return
          const events = await claimReminders()
          if (active && events.length) delivery.current({ events,
            system: system && document.hidden && prefsRef.current.enabled && systemPermission() === 'granted',
            hideTitle: prefsRef.current.hideTitle })
        }
        if (!document.hidden) { await claim(false); return }
        if (prefsRef.current.enabled && systemPermission() === 'granted') await ifAllHidden(() => claim(true))
      } catch (reason) { fail(reason) } finally {
        busy = false
        if (queued) { queued = false; void drain() }
      }
    }
    function refresh() {
      if (!active || failed) return
      clearTimeout(timer)
      stop?.()
      const v = ++epoch
      stop = watchReminders(next => {
        if (!active || v !== epoch || failed) return
        setError('')
        setObservedAt(Date.now())
        latest = next
        setSnapshot(next)
        clearTimeout(timer)
        // One deadline timer for the shell, not one per task. Resubscription
        // also reevaluates floating deadlines after travel, sleep or a clock jump.
        timer = setTimeout(refresh, next.nextAt !== null
          ? Math.max(1, Math.min(recheckMs, next.nextAt - Date.now())) : recheckMs)
        void drain()
      }, reason => { if (v === epoch) fail(reason) })
    }
    function onModalChange() { setModal(overlayOpen()); if (!overlayOpen()) void drain() }
    const observer = new MutationObserver(records => {
      if (records.some(r => r.type === 'attributes' ||
        [...r.addedNodes, ...r.removedNodes].some(n => n instanceof Element &&
          (n.matches('dialog,[aria-modal],.theme-panel') || n.querySelector('dialog,[aria-modal],.theme-panel'))))) onModalChange()
    })
    observer.observe(document.body, { attributes: true, attributeFilter: ['open','aria-modal'], childList: true, subtree: true })
    function resume() { if (!document.hidden) refresh(); else void drain() }
    refresh()
    window.addEventListener('pageshow', refresh)
    window.addEventListener('focus', resume)
    document.addEventListener('visibilitychange', resume)
    return () => {
      active = false; clearTimeout(timer); stop?.(); observer.disconnect(); stopPresence()
      window.removeEventListener('pageshow', refresh)
      window.removeEventListener('focus', resume)
      document.removeEventListener('visibilitychange', resume)
    }
  }, [generation])
  return { snapshot, observedAt, error, modal, retry: () => setGeneration(v => v + 1) }
}

export function useSystemPrefs() {
  const [prefs, setPrefs] = useState(readPrefs)
  const [permission, setPermission] = useState(systemPermission)
  useEffect(() => {
    let stopped = false
    let watch: PermissionStatus | undefined
    const refresh = () => { setPermission(systemPermission()) }
    function storage(e: StorageEvent) { if (!e.key || e.key === 'orbit.reminders.system.v1') setPrefs(readPrefs()) }
    try {
      void navigator.permissions?.query({name: 'notifications'}).then(value => {
        if (stopped) return
        watch = value; watch.addEventListener('change', refresh); refresh()
      }).catch(() => {})
    } catch { /* Some browsers reject this permission descriptor synchronously. */ }
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('focus', refresh)
    window.addEventListener('storage', storage)
    return () => {
      stopped = true; watch?.removeEventListener('change', refresh)
      document.removeEventListener('visibilitychange', refresh); window.removeEventListener('focus', refresh)
      window.removeEventListener('storage', storage)
    }
  }, [])
  return { prefs, setPrefs, permission, setPermission }
}
