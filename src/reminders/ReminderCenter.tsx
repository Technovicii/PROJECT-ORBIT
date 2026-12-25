import { createPortal } from 'react-dom'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Bell, BellRing, CircleAlert, Clock, X } from 'lucide-react'
import { readReminder, readAllReminders, snoozeReminder, cancelSnooze, type ReminderEvent } from '../tasks/reminderService'
import { taskErrorMessage } from '../tasks/taskWorkspace'
import { deadlineText, overdue, relativeDeadline, stamp } from './reminderDisplay'
import { presenceLocks, savePrefs, systemPermission } from './systemDelivery'
import { hasModal, useReminderRuntime, useSystemPrefs } from './useReminderRuntime'
import './reminders.css'

type Tab = ReminderEvent['status']
const names: Record<Tab,string> = { unread: '待处理', snoozed: '稍后提醒', read: '已读' }
const emptyText: Record<Tab,string> = { unread: '没有待处理的提醒。', snoozed: '没有稍后提醒的任务。', read: '还没有已读提醒。' }
type Props = { onViewTask: (taskId: string) => Promise<boolean> }

export function ReminderCenter({ onViewTask }: Props) {
  const [open, setOpen] = useState(false), [tab, setTab] = useState<Tab>('unread')
  const [card, setCard] = useState<string[]>([])
  const [note, setNote] = useState(''), [undo, setUndo] = useState<{id:string;revision:number} | null>(null), [working, setWorking] = useState(false)
  const { prefs, setPrefs, permission, setPermission } = useSystemPrefs()
  const busy = useRef(false), trigger = useRef<HTMLButtonElement>(null), holder = useRef<HTMLDivElement>(null)
  const [workspace,setWorkspace] = useState<Element|null>(null)
  const attach = useCallback((node: HTMLDivElement|null) => {
    holder.current = node
    setWorkspace(node?.closest('.workspace') ?? null)
  }, [])
  const cardBox = useRef<HTMLElement>(null)
  const panel = useRef<HTMLElement>(null), alive = useRef(true)
  const systemNotes = useRef(new Map<Notification, string[]>())
  const panelId = useId(), labelId = useId()
  function panelOpen(value: Tab = 'unread') { setTab(value); setOpen(true); setCard([]); setNote(''); setUndo(null) }
  function closePanel(focusBell = true) {
    setOpen(false); setNote(''); setUndo(null)
    if (focusBell) trigger.current?.focus({ preventScroll: true })
  }
  function dismissCard() {
    if (cardBox.current?.contains(document.activeElement)) trigger.current?.focus({preventScroll:true})
    setCard([])
  }
  async function run(action: () => Promise<void>) {
    if (busy.current) return
    busy.current = true; setWorking(true)
    try { await action() } catch (err) { if (alive.current) setNote(taskErrorMessage(err)) }
    finally { busy.current = false; if (alive.current) setWorking(false) }
  }
  function view(row: ReminderEvent) {
    return run(async () => {
      const ok = await onViewTask(row.taskId)
      if (!alive.current) return
      if (!ok) { setNote('未打开目标任务，原提醒状态未更改。'); return }
      closePanel(false); setCard(ids => ids.filter(id => id !== row.id))
      if (row.status === 'unread') await readReminder(row)
    })
  }
  const viewLatest = useRef(view)
  useEffect(() => { viewLatest.current = view })
  const { snapshot, observedAt: now, error, modal, retry } = useReminderRuntime(({events, system, hideTitle}) => {
    if (system) {
      try {
        const single = events.length === 1
        const notification = new Notification(single && !hideTitle ? events[0].title : 'PROJECT ORBIT · 截止提醒', {
          body: single ? '一项任务需要关注，打开工作台查看。' : `${events.length} 项任务需要关注，打开工作台查看。`,
        })
        systemNotes.current.set(notification, events.map(r=>r.id))
        notification.onclick = () => {
          notification.close(); window.focus()
          // An OS click never jumps through a native modal or a dirty editor.
          // A summary has no single target; open its inbox instead.
          if (!alive.current) return
          if (hasModal()) { setNote('提醒已保存在通知中心，可在结束当前操作后查看。'); return }
          if (single) void viewLatest.current(events[0])
          else panelOpen()
        }
        notification.onclose = () => systemNotes.current.delete(notification)
        notification.onerror = () => {
          systemNotes.current.delete(notification)
          if (alive.current) setCard(previous=>[...new Set([...previous,...events.map(r=>r.id)])])
        }
        return
      } catch { /* e.g. Android requires a service worker: keep the local record. */ }
    }
    if (!open || document.hidden) setCard(previous => [...new Set([...previous,...events.map(r => r.id)])])
  }, prefs)
  const rows = snapshot.events
  const unread = rows.filter(r => r.status === 'unread')
  const byId = new Map(unread.map(r => [r.id,r]))
  const visibleCard = card.flatMap(id => byId.has(id) ? [byId.get(id)!] : [])
  const shown = !!visibleCard.length && !modal && !open && !document.hidden
  const single = visibleCard.length === 1 ? visibleCard[0] : undefined
  const late = visibleCard.filter(r => overdue(r, now)).length
  const summary = `${visibleCard.length} 项任务需要关注 · ${late} 项已逾期`
  const undoRow = rows.find(r => r.id === undo?.id && r.revision === undo.revision && r.status === 'snoozed')
  const key = visibleCard.map(r=>r.id).join('|')
  useEffect(() => {
    for (const [n, ids] of systemNotes.current) if (ids.some(id => !snapshot.events.some(r => r.id===id && r.status==='unread'))) {
      n.close(); systemNotes.current.delete(n)
    }
  }, [snapshot])
  useEffect(() => {
    alive.current = true
    const notes = systemNotes.current
    return () => { alive.current = false; for (const n of notes.keys()) n.close(); notes.clear() }
  }, [])
  useEffect(() => {
    const node = cardBox.current
    if (!node || !shown || !key || working) return
    let hovered = node.matches(':hover'), focused = node.contains(document.activeElement)
    let remaining = 10_000, started = 0, timer: number | undefined
    function update() {
      if (timer !== undefined) {
        remaining -= performance.now() - started
        clearTimeout(timer); timer = undefined
      }
      if (hovered || focused) return
      started = performance.now()
      timer = window.setTimeout(() => setCard([]), Math.max(0,remaining))
    }
    function enter() { hovered = true; update() }
    function leave() { hovered = false; update() }
    function focusIn() { focused = true; update() }
    function focusOut(e: FocusEvent) { focused = e.relatedTarget instanceof Node && node!.contains(e.relatedTarget); update() }
    update()
    node.addEventListener('pointerenter',enter); node.addEventListener('pointerleave',leave)
    node.addEventListener('focusin',focusIn); node.addEventListener('focusout',focusOut)
    return () => {
      clearTimeout(timer)
      node.removeEventListener('pointerenter',enter); node.removeEventListener('pointerleave',leave)
      node.removeEventListener('focusin',focusIn); node.removeEventListener('focusout',focusOut)
    }
  }, [shown,key,working])
  useEffect(() => {
    if (!open) return
    panel.current?.focus({preventScroll:true})
    function outside(e: PointerEvent) {
      if (!holder.current?.contains(e.target as Node)) setOpen(false)
    }
    function esc(e: KeyboardEvent) {
      if (e.key === 'Escape' && !e.isComposing && e.keyCode !== 229 && !hasModal()) {
        e.preventDefault(); e.stopPropagation(); setOpen(false); trigger.current?.focus({preventScroll:true})
      }
    }
    document.addEventListener('pointerdown',outside)
    document.addEventListener('keydown',esc,true)
    return () => { document.removeEventListener('pointerdown',outside); document.removeEventListener('keydown',esc,true) }
  }, [open])
  useEffect(() => {
    if (!note || open || modal || working) return
    const timer = setTimeout(() => { setNote(''); setUndo(null) }, 10_000)
    return () => clearTimeout(timer)
  }, [note,open,modal,working])

  function later(row: ReminderEvent) {
    void run(async () => {
      const start = Date.now(), at = start + 600_000
      await snoozeReminder(row, start)
      if (!alive.current) return
      setCard(ids=>ids.filter(id=>id!==row.id)); setUndo({id:row.id,revision:row.revision+1})
      setNote(`稍后提醒：${stamp(at)}${overdue(row,at) ? '（届时已逾期）' : ''}。截止时间不变。`)
    })
  }
  function cancel(row: ReminderEvent) {
    void run(async () => { await cancelSnooze(row); setUndo(null); setNote('已取消稍后提醒，可在待处理中查看。') })
  }
  function permissionAction() {
    void run(async () => {
      if (permission === 'granted' && prefs.enabled) {
        const next = {...prefs,enabled:false}; savePrefs(next); setPrefs(next); return
      }
      let result = systemPermission()
      if (result === 'default') {
        try { result = await Notification.requestPermission() }
        catch { result = systemPermission(); setNote('系统通知请求未成功，仍可在应用内查看提醒。') }
      }
      setPermission(result)
      const next = {...prefs,enabled:result === 'granted'}; savePrefs(next); setPrefs(next)
    })
  }
  const notice = note && <div className="reminder-feedback" role="status">{note}
    {undoRow && <button disabled={working} onClick={()=>cancel(undoRow)}>撤销稍后</button>}</div>
  const filtered = rows.filter(r=>r.status===tab)
  return <div className="reminders" ref={attach}>
    <button className="icon-button reminder-bell" ref={trigger} aria-expanded={open} aria-controls={open ? panelId : undefined}
      aria-haspopup="dialog" aria-label={unread.length ? `通知中心，${unread.length} 条未读` : '通知中心'} title="通知中心"
      onClick={()=>open ? closePanel() : panelOpen()}>
      <Bell aria-hidden="true"/>{unread.length>0 && <span className="reminder-badge" aria-hidden="true">{unread.length>99 ? '99+' : unread.length}</span>}
    </button>
    <span className="reminder-live" aria-live="polite" aria-atomic="true">{shown &&
      (single ? relativeDeadline(single,now)+'：'+single.title+'，截止 '+deadlineText(single) : summary)}</span>
    {open && <section className="reminder-panel" ref={panel} id={panelId} role="dialog" aria-labelledby={labelId} tabIndex={-1}>
      <div className="reminder-heading"><BellRing aria-hidden="true"/><h2 id={labelId}>通知中心</h2>
        <button className="icon-button" aria-label="关闭通知中心" onClick={()=>closePanel()}><X/></button></div>
      <div className="reminder-tabs" role="group" aria-label="提醒分类">
        {(Object.keys(names) as Tab[]).map(t=><button key={t} aria-pressed={t===tab} onClick={()=>{setTab(t);setNote('')}}>{names[t]}</button>)}
      </div>
      {error ? <div className="reminder-feedback" role="alert">{error} <button onClick={retry}>重试提醒</button></div> :
        <>{tab==='unread' && unread.length>0 && <button className="reminder-read-all" disabled={working}
          onClick={()=>void run(async()=>{await readAllReminders(); setNote('已将待处理提醒全部标为已读。')})}>全部已读</button>}
          {filtered.length ? <ul className="reminder-list">{filtered.map(row=><li key={row.id} data-reminder-event={row.id}>
            <strong>{row.title}</strong><p>截止：{deadlineText(row)}</p>
            {row.snoozeUntil !== null && row.status==='snoozed' ? <p><Clock/>下次提醒：{stamp(row.snoozeUntil)}{overdue(row,row.snoozeUntil) && '（届时已逾期）'}</p>
              : <p className={overdue(row,now) ? 'reminder-late' : ''}>{overdue(row,now) && <CircleAlert/>}{relativeDeadline(row,now)}</p>}
            <div className="reminder-actions"><button disabled={working} onClick={()=>void view(row)}>查看任务</button>
              {tab==='unread' && <><button disabled={working} onClick={()=>later(row)}>10 分钟后提醒</button>
                <button disabled={working} onClick={()=>void run(()=>readReminder(row))}>标为已读</button></>}
              {tab==='snoozed' && <button disabled={working} onClick={()=>cancel(row)}>取消稍后</button>}
            </div></li>)}</ul> : <p className="reminder-empty">{emptyText[tab]}</p>}</>}
      {notice}
      <details className="reminder-settings"><summary>系统通知设置</summary>
        <p>仅在所有工作台标签页都在后台、页面仍运行且浏览器允许时尝试发送。休眠、后台节流或免打扰可能延迟或拦截；关闭全部页面后会在重开时补查。</p>
        <p>系统通知不显示备注或子任务。</p>
        <label><input type="checkbox" checked={prefs.hideTitle} onChange={e=>{
          const next={...prefs,hideTitle:e.target.checked}; savePrefs(next); setPrefs(next)
        }}/>在系统通知中隐藏任务标题</label>
        {permission==='unsupported' || !presenceLocks() ? <p>当前环境不支持安全的后台通知，应用内提醒仍可用。</p>
          : permission==='denied' ? <p>浏览器已禁止通知，可在站点设置中更改；应用内提醒仍可用。</p>
          : <button disabled={working} onClick={permissionAction}>{permission==='granted' && prefs.enabled ? '关闭系统通知' : '开启系统通知'}</button>}
      </details>
    </section>}
    {workspace && !open && !modal && (shown || !!notice) && createPortal(
      <div className="reminder-tray reminders">
      {shown && <section role="region" aria-label="截止提醒" className="reminder-float" ref={cardBox}>
      <div className={'reminder-heading'+(late?' reminder-late':'')}>{late ? <CircleAlert/> : <BellRing/>}
        <span>{single ? relativeDeadline(single,now) : summary}</span>
        <button className="icon-button" aria-label="收起提醒" onClick={dismissCard}><X/></button></div>
      {single ? <><strong className="reminder-card-title">{single.title}</strong><p>截止：{deadlineText(single)}</p>
        <div className="reminder-actions"><button disabled={working} onClick={()=>void view(single)}>查看任务</button>
          <button disabled={working} onClick={()=>later(single)}>10 分钟后提醒</button></div></> :
        <><p>同一时间的提醒已合并，不会依次弹出。</p><button onClick={()=>panelOpen()}>打开通知中心</button></>}
      {notice}
    </section>}
      {!shown && notice && <div className="reminder-toast">{notice}</div>}
      </div>, workspace)}
  </div>
}
