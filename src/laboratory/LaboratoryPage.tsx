import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { ArrowLeft, ArrowUpRight, ChevronRight, CircleHelp, Clock3, Download, Eraser, FlaskConical, Search, ShieldCheck, Star } from 'lucide-react'
import type { RegisterLeaveGuard } from '../navigation'
import { findTool, readPreferences, searchTools, writePreferences, type LabPreferences } from './catalog'
import { catalog, toolIds, type RegisteredTool } from './registry'
import { ToolRuntime } from './runtime'
import { ToolMemory } from './session'
import { forgetPlaneDrafts } from './tools/plot/planeDraft'
import { RetryableView } from './LazyBoundary'
import './laboratory.css'

type Active = {id: string; tab: string}
const viewKey = (active: Active | null) => active ? active.id + '/' + active.tab : 'home'

export default function LaboratoryPage({registerLeaveGuard}: {registerLeaveGuard: RegisterLeaveGuard}) {
  const [active, setActive] = useState<Active | null>(null)
  const [preferences, setPreferences] = useState(() => readPreferences(toolIds))
  const [query, setQuery] = useState('')
  const [help, setHelp] = useState(false)
  const [notice, setNotice] = useState({text:'', sequence:0})
  const feedback = useCallback((message:string) => {
    setNotice(prev => ({text:message, sequence:prev.sequence+1}))
  }, [])
  useEffect(() => {
    if (!notice.text) return
    const timer = window.setTimeout(() => setNotice(prev =>
      prev.sequence === notice.sequence ? {...prev,text:''} : prev), 4500)
    return () => clearTimeout(timer)
  }, [notice])
  const [preparation, setPreparation] = useState<'idle'|'busy'|'ready'|'failed'>('idle')
  const [generation, setGeneration] = useState(0)
  const [session] = useState(() => new Map<string, ToolMemory>())
  const tool = active ? findTool(catalog, active.id) : undefined
  const [lastTabs] = useState(() => new Map<string, string>())
  const [scroll] = useState(() => new Map<string, number>())
  const root = useRef<HTMLElement>(null), heading = useRef<HTMLHeadingElement>(null)
  const pendingFocus = useRef<'heading'|'source'|null>(null), source = useRef<string | null>(null)
  const isMounted = useRef(false), pendingOffline = useRef(false)
  useEffect(() => { isMounted.current = true; return () => { isMounted.current = false } }, [])
  useEffect(() => {
    registerLeaveGuard(() => ![...session.values()].some(group => group.dirty) ||
      window.confirm('离开工具实验室将清除本次输入和结果。确定离开吗？'))
    return () => registerLeaveGuard(null)
  }, [session, registerLeaveGuard])
  const persist = useCallback((edit: (prev:LabPreferences) => LabPreferences) => {
    setPreferences(edit)
  }, [])
  const prevPrefs = useRef(preferences)
  useEffect(() => {
    if (prevPrefs.current !== preferences) {
      writePreferences(preferences, toolIds)
      prevPrefs.current = preferences
    }
  }, [preferences])
  const toggleFavorite = (id: string) => persist(p => ({...p, favorites: p.favorites.includes(id)
    ? p.favorites.filter(key => key !== id) : [...p.favorites, id]}))
  function jump(next: Active | null) {
    const main = root.current?.closest('main')
    if (main) {scroll.set(viewKey(active), main.scrollTop); main.scrollTop = 0}
    setHelp(false); feedback(''); setActive(next)
  }
  function open(id: string, tabId?: string) {
    const selected = findTool(catalog, id)
    if (!selected) { feedback('未找到这个内置工具。'); return }
    const tab = selected.tabs.find(t => t.id === (tabId || lastTabs.get(id))) || selected.tabs[0]
    if (!session.has(id)) session.set(id, new ToolMemory())
    lastTabs.set(id, tab.id)
    persist(p => ({...p, recent:[id, ...p.recent.filter(key => key !== id)].slice(0,6)}))
    source.current = id; pendingFocus.current = 'heading'
    jump({id,tab:tab.id})
  }
  function back() {
    if (active && (active.id==='image' || active.id==='pdf')) {
      if (session.get(active.id)?.dirty && !window.confirm('离开此工作台将清除本次素材、操作和结果。确定离开吗？')) return
      session.delete(active.id)
    }
    pendingFocus.current = 'source'; jump(null)
  }
  function selectTab(tab: string) {
    if (!tool || active?.tab === tab) return
    lastTabs.set(tool.id, tab); jump({id:tool.id, tab})
  }
  function clear() {
    if (!tool || !window.confirm(tool.id === 'math' ? '清空本次数学工具的输入、会话历史和结果？已收藏公式和显式开启的持久历史保留，可在数学工具内单独清除。' : tool.id==='plot' ? '清空此绘图工具组的全部输入、结果及本标签页主动暂存的曲线草稿？不影响其他工具。' : '清空此工具组的全部输入、历史和结果？其他工具不会改变。')) return
    session.set(tool.id, new ToolMemory())
    for (const tab of tool.tabs) scroll.delete(viewKey({id:tool.id,tab:tab.id}))
    const cleared = tool.id !== 'plot' || forgetPlaneDrafts()
    setGeneration(n => n + 1); feedback(cleared ? '已清空此工具组' : '已清空本次绘图输入；浏览器未允许移除标签页暂存副本。')
  }
  useLayoutEffect(() => {
    if (pendingFocus.current === 'heading') heading.current?.focus({preventScroll:true})
    if (pendingFocus.current === 'source' && source.current) {
      const el = root.current?.querySelector<HTMLElement>(`[data-tool-entry="${source.current}"]`) || heading.current
      el?.focus({preventScroll:true})
    }
    pendingFocus.current = null
    if (!active) {
      const main = root.current?.closest('main'); if (main) main.scrollTop = scroll.get('home') || 0
    }
  }, [active, scroll])
  async function prepareOffline() {
    if (pendingOffline.current || preparation === 'ready') return
    pendingOffline.current = true; setPreparation('busy')
    // Explicit and only for executable assets shipped with ORBIT; never cache or send input.
    try {
      await Promise.all(catalog.map(async t => { const mod = await t.load(); await mod.prepareOffline?.() }))
      if (isMounted.current) setPreparation('ready')
    } catch { if (isMounted.current) setPreparation('failed') }
    finally { pendingOffline.current = false }
  }
  const tabsKeyboard = (event: KeyboardEvent<HTMLElement>) => {
    if (!tool || !active) return
    const at = tool.tabs.findIndex(t => t.id === active.tab)
    const i = event.key === 'ArrowRight' ? (at + 1) % tool.tabs.length :
      event.key === 'ArrowLeft' ? (at - 1 + tool.tabs.length) % tool.tabs.length :
      event.key === 'Home' ? 0 : event.key === 'End' ? tool.tabs.length - 1 : -1
    if (i >= 0) { event.preventDefault(); selectTab(tool.tabs[i].id); event.currentTarget.querySelectorAll<HTMLButtonElement>('[role=tab]')[i]?.focus() }
  }
  const matches = useMemo(() => searchTools(catalog, query), [query])
  function quick(name: string, ids: string[]) {
    if (!ids.length || query.trim()) return null
    return <div className="lab-quick"><span>{name === '常用' ? <Star aria-hidden="true"/> : <Clock3 aria-hidden="true"/>}{name}</span>
      {ids.map(id => {const item = findTool(catalog, id); return item && <button key={id} onClick={() => open(id)}>{item.name}</button>})}</div>
  }
  const hint = preferences.favorites.includes(tool?.id || '')
  const restoreOffset = scroll.get(viewKey(active)) || 0
  return <section ref={root} className="lab-page" aria-labelledby="lab-heading">
    {!active || !tool ? <>
      <div className="lab-heading-row"><div><p className="lab-eyebrow"><FlaskConical aria-hidden="true"/>LABORATORY</p>
        <h2 id="lab-heading" ref={heading} tabIndex={-1}>工具实验室</h2><p className="lab-lead">扫码、计算、整理文本。在这里处理，不必把内容交给网站。</p></div>
        <label className="lab-search"><Search aria-hidden="true"/><input type="search" aria-label="搜索工具" placeholder="搜索工具或关键词" value={query} onChange={e => setQuery(e.target.value)}/></label></div>
      {(preferences.favorites.length > 0 || preferences.recent.length > 0) && !query.trim() && <div className="lab-shortcuts">
        {quick('常用',preferences.favorites)}{quick('最近',preferences.recent)}</div>}
      <div className="lab-section-heading"><h3>{query.trim() ? '搜索结果' : '工具组'}</h3><span>{matches.length} 组</span></div>
      <div className="lab-catalog">{matches.map(item => <article key={item.id} className={'lab-card lab-'+item.id}>
        <div className="lab-card-top"><span className="lab-symbol"><item.icon aria-hidden="true"/></span>
        <Favorite item={item} marked={preferences.favorites.includes(item.id)} onClick={() => toggleFavorite(item.id)}/></div>
        <p className="lab-category">{item.category}</p>
        <h4><button data-tool-entry={item.id} onClick={() => open(item.id)}>{item.name}<ArrowUpRight aria-hidden="true"/></button></h4>
        <p className="lab-description">{item.description}</p><div className="lab-card-links">{item.tabs.map(tab =>
          <button key={tab.id} onClick={() => open(item.id, tab.id)}>{tab.name}<ChevronRight aria-hidden="true"/></button>)}</div>
      </article>)}</div>
      {!matches.length && <div className="lab-empty"><Search aria-hidden="true"/><h4>没有匹配的工具</h4><p>试试“扫码”“角度”或“字数”。</p>
        <button className="lab-button" onClick={() => setQuery('')}>清除搜索</button></div>}
      <div className="lab-offline"><span><ShieldCheck aria-hidden="true"/>工具输入默认仅本次会话。主动收藏的公式和显式开启的计算历史可保存在本机；绘图草稿可手动暂存在本标签页。</span>
        {preparation !== 'ready' && <button type="button" disabled={preparation === 'busy'} onClick={prepareOffline}><Download aria-hidden="true"/>
          {preparation === 'busy' ? '正在准备…' : preparation === 'failed' ? '重试离线准备' : '准备离线使用'}</button>}
        <span role="status">{preparation === 'ready' ? '本页工具资源已就绪，可断网使用。' :
          preparation === 'failed' ? '未能载入全部工具。请恢复应用连接后重试。' : ''}</span>
      </div>
    </> : <>
      <nav className="lab-breadcrumb" aria-label="工具路径"><button onClick={back}><ArrowLeft aria-hidden="true"/>工具实验室</button>
        <ChevronRight aria-hidden="true"/><span>{tool.category}</span></nav>
      <div className="lab-tool-heading"><div><p className="lab-eyebrow">LABORATORY / {tool.id.toUpperCase()}</p>
        <h2 id="lab-heading" ref={heading} tabIndex={-1}>{tool.name}</h2></div>
        <div className="lab-actions"><Favorite item={tool} marked={hint} onClick={() => toggleFavorite(tool.id)}/>
          <button className="lab-button" aria-expanded={help} aria-controls="lab-help" onClick={() => setHelp(v => !v)}><CircleHelp aria-hidden="true"/>使用提示</button>
          <button className="lab-button" onClick={clear}><Eraser aria-hidden="true"/>清空此组</button></div></div>
      {help && <p className="lab-help" id="lab-help">{tool.hint}</p>}
      <div role="tablist" aria-label={tool.name+'功能'} className="lab-tabs" onKeyDown={tabsKeyboard}>{tool.tabs.map(t =>
        <button key={t.id} id={'lab-tab-'+t.id} aria-controls="lab-panel" role="tab" aria-selected={active.tab===t.id}
          tabIndex={active.tab===t.id ? 0 : -1} onClick={() => selectTab(t.id)}>{t.name}</button>)}</div>
      <ToolRuntime.Provider value={{memory:session.get(tool.id)!, angleMode:preferences.angleMode,
        setAngleMode:angleMode => persist(p => ({...p,angleMode})), feedback}}>
        <div role="tabpanel" id="lab-panel" aria-labelledby={'lab-tab-'+active.tab} className="lab-panel">
          <ToolView key={tool.id+'/'+active.tab+'/'+generation} tool={tool} tab={active.tab} back={back} offset={restoreOffset}/>
        </div>
      </ToolRuntime.Provider>
    </>}
    <p className="lab-feedback" role="status" aria-atomic="true">{notice.text}</p>
  </section>
}

function ToolView({tool,tab,back,offset}: {tool:RegisteredTool;tab:string;back:()=>void;offset:number}) {
  const anchor = useRef<HTMLDivElement>(null)
  const restore = useCallback(() => {
    const main = anchor.current?.closest('main')
    if (main) main.scrollTop = offset
  }, [offset])
  return <div ref={anchor}><RetryableView label={tool.name} load={tool.load} viewProps={{tab}} onBack={back} onReady={restore}/></div>
}

function Favorite({item, marked, onClick}: {item: RegisteredTool; marked:boolean;onClick:()=>void}) {
  const label = (marked ? '取消常用：' : '设为常用：')+item.name
  return <button type="button" className="lab-favorite" aria-pressed={marked} title={label} aria-label={label} onClick={onClick}>
    {marked ? <Star fill="currentColor" aria-hidden="true"/> : <Star aria-hidden="true"/>}</button>
}
