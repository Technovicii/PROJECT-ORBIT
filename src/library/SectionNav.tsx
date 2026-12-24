import { useEffect, useRef, useState, type FormEvent } from 'react'
import { FolderPlus, HardDrive, Trash2 } from 'lucide-react'
import { libraryService, storageMessage, type LibrarySection } from './libraryService'

type Scope = string | null | undefined

type Props = {
  sections: LibrarySection[]
  scope: Scope
  counts: ReadonlyMap<Scope, number>
  view: 'files' | 'storage' | 'trash'
  trashCount: number
  manage: (view: 'storage' | 'trash') => void
  onSelect: (value: Scope) => void
}

export function SectionNav({ sections, scope, counts, onSelect, view, trashCount, manage }: Props) {
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const trigger = useRef<HTMLButtonElement>(null)

  const wasCreating = useRef(false)
  useEffect(() => {
    if (wasCreating.current && !creating) trigger.current?.focus()
    wasCreating.current = creating
  }, [creating])

  function finish() {
    setCreating(false)
    setName('')
    setError('')
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending || !name.trim()) return
    setPending(true)
    setError('')
    try {
      const section = await libraryService.createSection(name)
      onSelect(section.id)
      finish()
    } catch (reason) {
      setError(storageMessage(reason))
    } finally {
      setPending(false)
    }
  }

  function sectionButton(id: Scope, label: string) {
    return (
      <button key={id ?? (id === null ? 'view-unfiled' : 'view-all')} type="button"
        aria-label={label} aria-pressed={view === 'files' && scope === id} className="library-section-button" onClick={() => onSelect(id)}>
        <span><bdi>{label}</bdi></span><small aria-hidden="true">{counts.get(id) ?? 0}</small>
      </button>
    )
  }

  return (
    <div className="library-sections">
      <div className="library-section-heading">
        <h3>资料板块</h3>
        <button ref={trigger} className="library-add-section" aria-expanded={creating}
          disabled={pending} onClick={() => { setCreating(!creating); setError('') }}>
          <FolderPlus aria-hidden="true" />新建板块
        </button>
      </div>
      {creating && (
        <form className="library-form new-section-form" onSubmit={create}>
          <label>板块名称<input autoFocus value={name} required disabled={pending}
            placeholder="例如：实习材料" onChange={event => setName(event.target.value)} /></label>
          {error && <span role="alert">{error}</span>}
          <div className="library-inline-actions">
            <button className="library-action solid" type="submit" disabled={pending || !name.trim()}>创建板块</button>
            <button className="library-action" type="button" disabled={pending} onClick={finish}>取消</button>
          </div>
        </form>
      )}
      <nav aria-label="资料板块">
        {sectionButton(undefined, '全部资料')}
        {sectionButton(null, '未分类')}
        {sections.map(section => sectionButton(section.id, section.name))}
      </nav>
      <nav aria-label="资料库管理" className="storage-nav">
        <button className="library-section-button" aria-label="存储管理" aria-pressed={view === 'storage'} onClick={()=>manage('storage')}>
          <span><HardDrive aria-hidden="true"/>存储管理</span></button>
        <button className="library-section-button" aria-label="回收站" aria-pressed={view === 'trash'} onClick={()=>manage('trash')}>
          <span><Trash2 aria-hidden="true"/>回收站</span><small aria-hidden="true">{trashCount}</small></button>
      </nav>
    </div>
  )
}
