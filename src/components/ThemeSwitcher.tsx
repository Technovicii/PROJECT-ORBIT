import { useLayoutEffect, useRef, useState } from 'react'
import { Check, ChevronDown, Monitor, Moon, Sun } from 'lucide-react'
import { useTheme } from '../theme/useTheme'

const options = {
  light: { label: '浅色', icon: Sun },
  dark: { label: '深色', icon: Moon },
  system: { label: '跟随系统', icon: Monitor },
} as const
const modes = ['light', 'dark', 'system'] as const

export function ThemeSwitcher() {
  const { mode, resolvedTheme, setMode } = useTheme()
  const [open, setOpen] = useState(false)
  const holder = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const { label } = options[mode]
  const Icon = options[resolvedTheme].icon

  useLayoutEffect(() => {
    if (!open) return
    holder.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus()
    function dismiss(event: PointerEvent) {
      if (!holder.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [open])

  function close() {
    setOpen(false)
    trigger.current?.focus()
  }

  return (
    <div ref={holder} className="theme-switcher"
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false) }}
      onKeyDown={event => { if (event.key === 'Escape' && open) close() }}>
      <button className="icon-button theme-trigger" ref={trigger} aria-label={`切换主题，当前${label}`}
        title={`切换主题 · ${label}`} aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon /><ChevronDown className="caret" />
      </button>
      {open && (
        <div className="theme-panel" role="group" aria-label="外观">
          <p>外观</p>
          {modes.map(value => {
            const { icon: Symbol, label: text } = options[value]
            return (
              <button key={value} aria-pressed={mode === value}
                onClick={() => { setMode(value); close() }}>
                <Symbol />{text}
                {value === 'system' && mode === 'system' && <small>· {options[resolvedTheme].label}</small>}
                {mode === value && <Check className="check" />}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
