import { useEffect, useRef, useState } from 'react'
import { Copy } from 'lucide-react'
import { useToolFeedback } from './sessionHooks'

export function CopyText({text, label = '复制结果'}: {text: string; label?: string}) {
  const feedback = useToolFeedback()
  const [manual, setManual] = useState<string | null>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const live = useRef(true)
  useEffect(() => { live.current = true; return () => { live.current = false } }, [])
  useEffect(() => { if (manual !== null) { field.current?.focus(); field.current?.select() } }, [manual])
  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      if (live.current) { setManual(null); feedback('已复制') }
    } catch {
      if (live.current) { setManual(text); feedback('剪贴板不可用，可从文本框手动复制。') }
    }
  }
  return <div className="lab-copy"><button type="button" className="lab-button" onClick={copy} disabled={!text}><Copy aria-hidden="true"/>{label}</button>
    {manual !== null && manual === text && <label>手动复制<textarea ref={field} readOnly value={text} aria-label="手动复制文本" /></label>}</div>
}
export function JumpToResult({targetId}: {targetId: string}) {
  return <button className="lab-button lab-jump" type="button" onClick={() => {
    const el = document.getElementById(targetId)
    if (el) { if (!el.hasAttribute('tabindex')) el.tabIndex = -1; el.focus({preventScroll: true}); el.scrollIntoView({block:'start'}) }
  }}>定位结果</button>
}
