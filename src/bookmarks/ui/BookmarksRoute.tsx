import { Component, lazy, Suspense, useState, type ReactNode } from 'react'
import type { RegisterLeaveGuard } from '../../navigation'

const load = () => lazy(() => import('./BookmarksPage'))
class RouteBoundary extends Component<{children:ReactNode; retry:()=>void}, {failed:boolean}> {
  state = {failed:false}
  static getDerivedStateFromError() { return {failed:true} }
  render() {
    return this.state.failed
      ? <section role="alert"><h2>网络收藏中心暂时无法打开</h2><p>收藏仍保存在本机。请检查应用文件并重试；更新应用后仍失败时，可刷新工作台再打开。</p><button className="icon-button" onClick={this.props.retry}>重试</button> <button onClick={()=>window.location.reload()}>刷新工作台</button></section>
      : this.props.children
  }
}
export function BookmarksRoute({registerLeaveGuard}:{registerLeaveGuard:RegisterLeaveGuard}) {
  const [{Page,version},setRoute] = useState(() => ({Page:load(),version:0}))
  return <RouteBoundary key={version} retry={()=>setRoute({Page:load(),version:version+1})}>
    <Suspense fallback={<p role="status">正在加载网络收藏中心…</p>}><Page registerLeaveGuard={registerLeaveGuard}/></Suspense>
  </RouteBoundary>
}
