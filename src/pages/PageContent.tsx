import { lazy, Suspense, useEffect, useState } from 'react'
import { ArrowUpRight, CalendarDays } from 'lucide-react'
import type { TaskRevealRequest } from '../tasks/taskReveal'
import { TasksPage } from '../tasks/TasksPage'
import { LibraryPage } from '../library/LibraryPage'
import { canvas, library, pageLabel, workspace, tasks, tools, type Module, type Navigate, type Page, type RegisterLeaveGuard } from '../navigation'

const CanvasPage = lazy(() => import('../canvas/CanvasPage'))

const dateFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'long' })
const weekday = new Intl.DateTimeFormat('zh-CN', { weekday: 'long' })

function Today() {
  const [date, setDate] = useState(() => new Date())
  useEffect(() => {
    const next = new Date(date)
    next.setHours(24, 0, 0, 0)
    const timer = window.setTimeout(() => setDate(new Date()), next.getTime() - Date.now())
    return () => window.clearTimeout(timer)
  }, [date])

  return <p className="date"><CalendarDays />{dateFormat.format(date)}　{weekday.format(date)}</p>
}

function OrbitArt() {
  return (
    <svg className="orbit-art" viewBox="0 0 540 280" fill="none" aria-hidden="true">
      <defs>
        <radialGradient id="planet" cx="28%" cy="14%" r="88%">
          <stop stopColor="var(--planet-lit)" />
          <stop offset=".48" stopColor="var(--planet-mid)" />
          <stop offset="1" stopColor="var(--planet-deep)" />
        </radialGradient>
        <linearGradient id="grid" x1="0" y1="0" x2="1" y2=".45">
          <stop stopColor="var(--wire)" stopOpacity=".95" />
          <stop offset="1" stopColor="var(--wire)" stopOpacity=".14" />
        </linearGradient>
        <clipPath id="globe"><circle r="85" /></clipPath>
      </defs>
      <g transform="translate(277 140)" stroke="currentColor">
        {Array.from({ length: 43 }, (_, i) => (
          <circle key={i} cx={(i * 173) % 534 - 297} cy={(i * i * 17) % 270 - 135}
            r={i % 7 ? .7 : 1.3} opacity={i % 3 ? .3 : .65} fill="currentColor" stroke="none" />
        ))}
        <path d="M-217 -50h10m-5 -5v10M152 48h10m-5 -5v10M-113 -101h6m-3 -3v6" opacity=".75" />
        <circle r="117" opacity=".25" strokeDasharray="2 5" />
        <circle r="149" opacity=".13" />
        <ellipse rx="248" ry="84" transform="rotate(-25)" opacity=".14" />
        <ellipse rx="181" ry="64" transform="rotate(-25)" opacity=".38" />
        <g transform="rotate(24)">
          <circle r="85" fill="url(#planet)" stroke="var(--wire)" />
          <g clipPath="url(#globe)" stroke="url(#grid)" strokeWidth=".86">
            {Array.from({ length: 44 }, (_, i) => (
              <path key={i} d={`M-90 ${i * 4 - 92} Q0 ${i * 4 - 25} 90 ${i * 4 - 92}`} />
            ))}
          </g>
        </g>
        <g transform="rotate(-25)">
          <path d="M-181 0a181 64 0 0 0 362 0" stroke="var(--ring)" strokeWidth="1.4" />
          <path d="M-231 0a231 42 0 1 0 462 0a231 42 0 1 0 -462 0" opacity=".5" />
          <circle cx="-156" cy="32.4" r="10" fill="currentColor" opacity=".14" />
          <circle cx="-156" cy="32.4" r="4.8" fill="var(--ring)" />
          <circle cx="171" cy="-21" r="5" fill="var(--ring)" />
          <circle cx="140" cy="33.4" r="3" fill="currentColor" />
        </g>
      </g>
    </svg>
  )
}

function WorkspaceArt({ id }: { id: typeof workspace[number]['id'] }) {
  return (
    <svg className="workspace-art" viewBox="0 0 160 128" aria-hidden="true"
      stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round">
      {id === 'tasks' ? (
        <g transform="rotate(-7 80 64)">
          <rect x="40" y="24" width="86" height="89" rx="8" fill="var(--art-back)" />
          <rect x="32" y="18" width="86" height="89" rx="8" fill="var(--art-paper)" />
          <rect x="56" y="13" width="38" height="13" rx="4" fill="var(--art-front)" />
          <path d="m45 44 4 4 8-9m-12 24 4 4 8-9" strokeWidth="3" fill="none" />
          <rect x="45" y="79" width="11" height="11" rx="2" fill="none" />
          <path d="M66 45h35M66 64h27M66 84h34" strokeWidth="2.5" />
        </g>
      ) : id === 'projects' ? (
        <g transform="rotate(-10 80 64)">
          <path fill="var(--art-back)" d="M28 94V29q0-6 6-6h31l13 13h48q6 0 6 6v52q0 6-6 6H34q-6 0-6-6Z" />
          <rect x="39" y="39" width="83" height="52" rx="4" fill="var(--art-paper)" transform="rotate(-7 80 65)" />
          <rect x="37" y="45" width="88" height="48" rx="4" fill="var(--art-paper)" />
          <path fill="var(--art-front)" d="M28 94 18 58q-1-5 4-5h91q5 0 6 5l10 38q1 4 5 2-2 4-9 4H38q-8 0-10-8Z" />
          <path d="M36 66h25m-23 6h15" strokeWidth="2.2" />
        </g>
      ) : id === 'canvas' ? (
        <g transform="rotate(-5 80 64)">
          <rect x="24" y="23" width="110" height="84" rx="8" fill="var(--art-back)" />
          <rect x="32" y="15" width="110" height="84" rx="8" fill="var(--art-paper)" />
          {Array.from({length: 24}, (_, i) => <circle key={i} cx={45 + (i % 6) * 16} cy={28 + Math.floor(i / 6) * 18} r="1.2" fill="currentColor" opacity=".58" stroke="none" />)}
          <path d="M67 48h37m-18-18v36" strokeWidth="1.6" opacity=".9"/>
        </g>
      ) : (
        <g transform="rotate(-8 80 64)">
          <path fill="var(--art-back)" d="M26 51 46 33h83l9 24-13 46H30Z" />
          <rect x="48" y="21" width="72" height="61" rx="4" fill="var(--art-front)" transform="rotate(9 84 51)" />
          <path fill="var(--art-paper)" d="M42 75V28q0-4 4-4h46l17 17v34Z" />
          <path fill="var(--art-front)" d="M92 24v17h17Z" />
          <path d="M53 38h24m-24 8h34" />
          <path fill="var(--art-back)" d="m122 61 16-10v43l-16 12Z" />
          <rect x="24" y="57" width="98" height="49" rx="5" fill="var(--art-front)" />
          <rect x="20" y="53" width="106" height="12" rx="3" fill="var(--art-back)" />
          <rect x="57" y="76" width="32" height="13" rx="3" fill="var(--art-paper)" />
          <path d="M65 82.5h16" />
        </g>
      )}
    </svg>
  )
}

function Library() {
  return (
    <LibraryPage>
      <WorkspaceArt id={library.id} />
    </LibraryPage>
  )
}

function usePageTitle(page: Page) {
  useEffect(() => {
    const previousTitle = document.title
    document.title = `${pageLabel(page)} · PROJECT ORBIT`
    return () => { document.title = previousTitle }
  }, [page])
}

function Placeholder({ page }: { page: Module }) {
  return (
    <section className="placeholder" data-module={page.id}>
      <span className="module-icon"><page.icon /></span>
      <h2>{page.title}</h2>
      <p>{page.description}。</p>
      <span className="status">规划中</span>
    </section>
  )
}

export function PageContent({ page, onNavigate, registerLeaveGuard, revealRequest }: {
  page: Page; onNavigate: Navigate; registerLeaveGuard: RegisterLeaveGuard; revealRequest?: TaskRevealRequest | null
}) {
  usePageTitle(page)
  if (page.id === tasks.id) return <TasksPage registerLeaveGuard={registerLeaveGuard} revealRequest={revealRequest} />
  if (page.id === library.id) return <Library />
  if (page.id === canvas.id) return <Suspense fallback={<p className="canvas-route-loading" role="status">正在加载无限画布…</p>}><CanvasPage registerLeaveGuard={registerLeaveGuard} /></Suspense>
  if (page.id !== 'dashboard') return <Placeholder page={page} />

  return (
    <div className="dashboard">
      <section className="welcome">
        <OrbitArt />
        <div className="intro">
          <Today />
          <h2>欢迎回来<span>。</span></h2>
          <p>这里是你的个人智能工作台</p>
        </div>
      </section>
      <section aria-labelledby="workspace-heading">
        <h2 id="workspace-heading">工作空间</h2>
        <div className="module-grid primary">
          {workspace.map(item => (
            <button key={item.id} className="module-card" data-module={item.id}
              onClick={() => onNavigate(item)}>
              <strong>{item.name}<ArrowUpRight className="arrow" /></strong>
              <span className="module-title">{item.title}</span>
              <span className="description">{item.description}</span>
              <WorkspaceArt id={item.id} />
            </button>
          ))}
        </div>
      </section>
      <section aria-labelledby="tools-heading">
        <h2 id="tools-heading">工具与资源</h2>
        <div className="module-grid tools">
          {tools.map(item => (
            <button key={item.id} className="module-card" data-module={item.id}
              onClick={() => onNavigate(item)}>
              <span className="module-icon"><item.icon /></span>
              <span><strong>{item.name}</strong><span className="description">{item.title}</span></span>
              <ArrowUpRight className="arrow" />
            </button>
          ))}
        </div>
      </section>
    </div>
  )
}
