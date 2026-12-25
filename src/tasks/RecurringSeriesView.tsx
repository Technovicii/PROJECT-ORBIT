import { useId, useLayoutEffect, useMemo, useRef } from 'react'
import { ChevronDown, Repeat } from 'lucide-react'
import type { Task } from './taskModel'
import type { RecurrenceSeries, SeriesStatus } from './recurrenceModel'
import { describeRule } from './recurrenceDates'
import { selectSeries, selectSeriesHistory } from './recurrenceSelectors'
import { SubtaskReadOnly } from './SubtaskFields'
import { localDateKey } from './taskDates'
import './recurringSeriesView.css'

export type SeriesExpansion = { id: string; focus?: boolean } | null

type Props = {
  expanded: SeriesExpansion
  onExpand: (target: SeriesExpansion) => void
  onAdd: (trigger: HTMLElement) => void
  series: readonly RecurrenceSeries[]
  tasks: readonly Task[]
  query: string
  status: SeriesStatus | 'all'
  busy: boolean
  onSelect: (task: Task, trigger: HTMLElement) => void
  onManage: (task: Task, series: RecurrenceSeries, action: 'pause'|'resume'|'end') => void
  onClear: () => void
}
const statusText = {active:'进行中', paused:'已暂停', ended:'已结束'}
function localActionTime(stamp: number) {
  const d = new Date(stamp)
  return localDateKey(d)+' '+String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0')
}
function schedule(task: Task) {
  return task.dueDate ? task.dueDate + ' · ' + (task.dueTime ?? '全天') : '未设置截止日期'
}

/** One real row per series. Expanded content references only persisted instances. */
export function RecurringSeriesView({series,tasks,query,status,busy,onSelect,onManage,onClear,onAdd,expanded,onExpand}: Props) {
  const expandedHeading = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    if (expanded?.focus) expandedHeading.current?.focus()
  }, [expanded])
  const uid = useId()
  const rows = useMemo(()=>selectSeries(series,query,status),[series,query,status])
  const byId = useMemo(()=>new Map(tasks.map(t=>[t.id,t])),[tasks])
  const latest = useMemo(()=>{
    const map = new Map<string,number>()
    for (const t of tasks) {
      if (t.seriesId && t.deletedAt === null && t.skippedAt == null && t.completedAt !== null) {
        map.set(t.seriesId,Math.max(t.completedAt,map.get(t.seriesId) ?? -Infinity))
      }
    }
    return map
  },[tasks])
  const history = useMemo(()=>expanded ? selectSeriesHistory(tasks,expanded.id) : [],[tasks,expanded])
  if (!rows.length) {
    const filtered = !!query.trim() || status !== 'all'
    return <div className="task-empty"><Repeat aria-hidden="true"/><h3>{filtered ? '没有匹配的周期任务' : '还没有周期任务'}</h3>
      {filtered ? <button type="button" className="task-text-btn" onClick={onClear}>重置搜索和筛选</button> :
        <><p>在这里创建和管理重复计划，也可以在添加普通任务时选择重复规则。</p>
          <button type="button" className="task-btn" aria-haspopup="dialog" disabled={busy}
            onClick={e=>onAdd(e.currentTarget)}>创建第一个周期任务</button></>}</div>
  }
  return <section aria-label="周期任务列表" className="task-series-view">
    {rows.map(s=>{
      const current = s.activeTaskId ? byId.get(s.activeTaskId) : undefined
      const live = current?.seriesId === s.id && current?.completedAt === null && current.skippedAt == null ? current : undefined
      const canManage = !!live && live.deletedAt === null && s.status !== 'ended'
      const open = expanded?.id === s.id
      const last = latest.get(s.id)
      const regionId = uid+'-'+s.id
      return <article className="task-series-item" key={s.id}>
        <button type="button" className="task-series-heading" aria-label={'查看系列：'+s.template.title} aria-expanded={open}
          ref={open ? expandedHeading : undefined} aria-controls={regionId} onClick={()=>onExpand(open ? null : {id:s.id})}>
          <ChevronDown aria-hidden="true" className={open ? undefined:'task-folded'} />
          <span className="task-series-title"><strong>{s.template.title}</strong>
            <span><Repeat aria-hidden="true"/>{describeRule(s.rule)}</span></span>
          <span className={'task-series-state task-series-state-'+s.status}>{statusText[s.status]}</span>
        </button>
        <dl className="task-series-metadata"><div><dt>{s.status === 'paused' ? '保留本次' : '下一次'}</dt><dd>
          {s.status === 'ended' ? '不再生成' : live && live.deletedAt !== null ? '本次已移入回收站' : live ? schedule(live) : '没有当前实例'}
        </dd></div><div><dt>最近完成</dt><dd>{last !== undefined ? localActionTime(last) : '暂无'}</dd></div></dl>
        <div id={regionId} hidden={!open} className="task-series-expanded">
          {open && <>
            <p className="task-series-note">首日 {s.anchorDate} · {s.template.dueTime ?? '全天'} ·
              {s.rule.endDate ? ` 至 ${s.rule.endDate}（含当天）` : ' 永不结束'}</p>
            {canManage && live ? <div className="task-series-actions">
              <button type="button" className="task-chip" disabled={busy} onClick={e=>onSelect(live,e.currentTarget)}>查看本次任务</button>
              <button type="button" className="task-chip" disabled={busy} onClick={()=>onManage(live,s,s.status === 'active'?'pause':'resume')}>
                {s.status === 'active' ? '暂停系列':'恢复系列'}</button>
              <button type="button" className="task-chip" disabled={busy} onClick={()=>onManage(live,s,'end')}>结束重复</button>
            </div> : <p className="task-series-note">{s.status === 'ended' ? '系列已结束，仅保留实际历史。' : live?.deletedAt != null ?
              '请先从回收站恢复本次任务，再管理系列。' : '没有可操作的当前实例，不能推进此系列。'}</p>}
            <h3>系列历史</h3>{history.length ? <ul className="task-series-history">{history.map(t=>{
              const skipped = t.skippedAt != null
              return <li key={t.id}><button type="button" onClick={e=>onSelect(t,e.currentTarget)} disabled={busy}>
                <span><b>{skipped ? '已跳过':'已完成'}</b> · {t.title}</span>
                <small>原计划 {t.scheduledDate} · {t.scheduledTime ?? '全天'}　{skipped?'跳过于':'完成于'} {localActionTime((t.skippedAt ?? t.completedAt)!)}</small>
              </button><SubtaskReadOnly items={t.subtasks}/></li>
            })}</ul> : <p className="task-series-note">暂无完成或跳过记录。</p>}
          </>}
        </div></article>
    })}
  </section>
}
