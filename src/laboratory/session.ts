// Owned by one Laboratory mount, never exported to persistent storage or URLs.
export class ToolMemory {
  private cells = new Map<string, {value: unknown; dirty: boolean}>()
  private listeners = new Set<() => void>()
  version = 0
  subscribe = (notify: () => void) => {
    this.listeners.add(notify)
    return () => { this.listeners.delete(notify) }
  }
  snapshot = () => this.version
  read<T>(key: string, initial: T): T { return this.cells.has(key) ? this.cells.get(key)!.value as T : initial }
  write<T>(key: string, next: T, initial: T, content: boolean) {
    const dirty = content && !Object.is(initial, next) && next != null && next !== '' &&
      !(Array.isArray(next) && next.length === 0)
    const old = this.cells.get(key)
    if (old && Object.is(old.value, next) && old.dirty === dirty) return
    this.cells.set(key, { value: next, dirty })
    this.version++
    for (const notify of this.listeners) notify()
  }
  get dirty() { return [...this.cells.values()].some(cell => cell.dirty) }
}
