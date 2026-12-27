import { Component, lazy, Suspense, useLayoutEffect, useState, type ComponentType } from 'react'
import { labDiagnostic, labFailureCode, loadLabView } from './viewFailure'

type ViewProps<P extends object> = {
  label: string; load: () => Promise<{default: ComponentType<P>}>; viewProps: P
  onBack?: () => void; onReady?: () => void
}
function AfterLoad({ready, settled}: {ready?: () => void; settled: () => void}) {
  useLayoutEffect(() => { settled(); ready?.() }, [ready, settled])
  return null
}

function FailureDetails({code}: {code: ReturnType<typeof labFailureCode>}) {
  const [notice, setNotice] = useState('')
  const diagnostic = labDiagnostic(code)
  async function copy() {
    try {
      await navigator.clipboard.writeText(diagnostic)
      setNotice('已复制脱敏错误信息。')
    } catch { setNotice('复制失败，请手动选择上方的错误信息。') }
  }
  return <details><summary>错误详情</summary>
    <p>{diagnostic}</p>
    <button type="button" className="lab-button" onClick={copy}>复制脱敏错误信息</button>
    <span role="status">{notice}</span>
  </details>
}

// Each mounted boundary owns its lazy instance. Retrying forgets React.lazy's
// cached rejection; a tool error never unmounts the catalog or its other drafts.
export class RetryableView<P extends object> extends Component<ViewProps<P>> {
  private newView = () => lazy(() => loadLabView(this.props.load))
  state = {failure: null as ReturnType<typeof labFailureCode> | null, View: this.newView()}
  private retried = false
  private settled = () => { this.retried = false }
  private retry = () => {
    this.retried = true
    this.setState({failure:null, View:this.newView()})
  }
  static getDerivedStateFromError(error: unknown) { return {failure:labFailureCode(error)} }
  render() {
    const {label,viewProps,onBack,onReady} = this.props
    const {failure,View} = this.state
    if (failure) return <section className="lab-failure" role="alert">
      <h3>{label}暂时无法打开</h3>
      {this.retried ? <>
        <p>{failure === 'LAB_VIEW_RENDER' ? '工具显示失败，可刷新页面或查看错误详情。' : '工具加载失败，可刷新页面或查看错误详情。'}</p>
        <p>重试或返回工具列表不会清除其他工具的输入；刷新前请先保存需要的内容。</p>
      </> : <p>请重试。其他工具和已输入的内容不受影响。</p>}
      <button type="button" className="lab-button" onClick={this.retry}>重试加载</button>
      {onBack && <button type="button" className="lab-button" onClick={onBack}>回到工具列表</button>}
      {this.retried && <FailureDetails code={failure}/>}
    </section>
    return <Suspense fallback={<p role="status">正在加载{label}…</p>}>
      <View {...viewProps}/><AfterLoad ready={onReady} settled={this.settled}/>
    </Suspense>
  }
}
