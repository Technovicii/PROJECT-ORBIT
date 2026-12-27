import { Component, lazy, Suspense, useState } from 'react'
import { Copy, House, LayoutGrid, RefreshCw, TriangleAlert } from 'lucide-react'
import { canvasModule, CanvasLoadError } from './canvasModule'
import { dashboard, type Navigate, type RegisterLeaveGuard } from '../navigation'
import { lastBoard, rememberBoard, setCanvasActive } from './canvasSession'
import './canvasFailure.css'

const load = canvasModule(() => import('./CanvasPage'))

type Props = { registerLeaveGuard: RegisterLeaveGuard; onNavigate: Navigate }
type Failure = 'LOAD' | 'RENDER'

// The boundary and its styles belong to the shell, outside the lazy module.
export class CanvasRoute extends Component<Props> {
  state = { View: lazy(load), failure: null as Failure | null, resume: lastBoard(), message: '' }
  private restoring = !!this.state.resume
  private retried = false
  private settled = () => { this.restoring = false; this.retried = false }

  static getDerivedStateFromError(error: unknown) {
    return { failure: error instanceof CanvasLoadError ? 'LOAD' : 'RENDER' }
  }

  componentDidCatch() {
    this.props.registerLeaveGuard(null)
    rememberBoard(null)
    setCanvasActive(false)
    // Only the first automatic board open may fall back without a user action.
    if (this.restoring && this.state.failure === 'RENDER') {
      this.setState({ failure: null, resume: null, message: '上次画布未能恢复，请从列表重新打开。' })
    }
    this.restoring = false
  }

  private retry = () => {
    // A second explicit attempt also drops the browser's failed module map.
    if (this.retried && this.state.failure === 'LOAD') {
      setCanvasActive(true)
      window.location.reload()
      return
    }
    this.retried = true
    this.setState({ View: lazy(load), failure: null, resume: null, message: '' })
  }

  render() {
    const { View, failure, resume, message } = this.state
    if (failure) return <CanvasFailure failure={failure} retry={this.retry}
      list={() => this.setState({ View: lazy(load), failure: null, resume: null, message: '' })}
      home={() => this.props.onNavigate(dashboard)} />
    return <Suspense fallback={<p className="canvas-route-loading" role="status">正在加载无限画布…</p>}>
      <View registerLeaveGuard={this.props.registerLeaveGuard} resume={resume} initialMessage={message} settled={this.settled} />
    </Suspense>
  }
}

function CanvasFailure({ failure, retry, list, home }: {
  failure: Failure; retry: () => void; list: () => void; home: () => void
}) {
  const [notice, setNotice] = useState('')
  const loading = failure === 'LOAD'
  // Never interpolate exception messages, stack traces, URLs or board metadata.
  const diagnostic = 'PROJECT ORBIT · CANVAS_' + failure + (loading ? ' · 模块加载失败' : ' · 视图渲染失败')
  async function copy() {
    try { await navigator.clipboard.writeText(diagnostic); setNotice('已复制') }
    catch { setNotice('复制失败，请手动选择上方信息。') }
  }
  return <section className="canvas-failure" aria-labelledby="canvas-failure-title">
    <div>
      <TriangleAlert aria-hidden="true" />
      <h2 id="canvas-failure-title" role="alert">无限画布暂时无法打开</h2>
      <p>{loading ? '画布资源加载失败，请检查连接后重新加载。' : '显示画布时遇到问题，请重新加载或返回列表打开其他画布。'}</p>
      <div>
        <button onClick={retry}><RefreshCw />重新加载</button>
        <button onClick={list}><LayoutGrid />返回画布列表</button>
        <button onClick={home}><House />返回首页</button>
      </div>
      <details>
        <summary>错误详情</summary>
        <p>{diagnostic}</p>
        <button onClick={copy}><Copy />复制脱敏错误信息</button>
        <span role="status">{notice}</span>
      </details>
    </div>
  </section>
}
