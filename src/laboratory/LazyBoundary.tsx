import { Component, lazy, Suspense, useLayoutEffect, type ComponentType } from 'react'

type ViewProps<P extends object> = {
  label: string; load: () => Promise<{default: ComponentType<P>}>; viewProps: P
  onBack?: () => void; onReady?: () => void
}
function AfterLoad({ready}: {ready: () => void}) {
  useLayoutEffect(ready, [ready])
  return null
}

// Each mounted boundary owns its lazy instance. Retrying forgets React.lazy's
// cached rejection; a tool error never unmounts the catalog or its other drafts.
export class RetryableView<P extends object> extends Component<ViewProps<P>> {
  state = {failed: false, View: lazy(this.props.load)}
  static getDerivedStateFromError() { return {failed: true} }
  render() {
    const {label,load,viewProps,onBack,onReady} = this.props
    const {failed,View} = this.state
    if (failed) return <section className="lab-failure" role="alert">
      <h3>{label}暂时无法打开</h3><p>请检查本地应用资源是否已加载，再试一次。其他工具和已输入的内容不受影响。</p>
      <button className="lab-button" onClick={() => this.setState({failed:false,View:lazy(load)})}>重试加载</button>
      {onBack && <button className="lab-button" onClick={onBack}>回到工具列表</button>}
    </section>
    return <Suspense fallback={<p role="status">正在加载{label}…</p>}>
      <View {...viewProps}/>{onReady && <AfterLoad ready={onReady}/>}
    </Suspense>
  }
}
