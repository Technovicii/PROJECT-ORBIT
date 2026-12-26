import type { Board } from './model'

export type Tab = 'active' | 'trash'
export type Sort = 'modified-desc' | 'modified-asc' | 'created-desc' | 'created-asc' | 'name-asc' | 'name-desc' | 'deleted-desc' | 'deleted-asc'
type Filters = { search: string; sort: Sort; scroll: number }
interface View { tab: Tab; active: Filters; trash: Filters; lastFocus?: string }
// Kept by CanvasPage while the editor is mounted; scroll events do not render the page.
export function newCatalogView() {
  const state: View = { tab: 'active', active: { search: '', sort: 'modified-desc', scroll: 0 }, trash: { search: '', sort: 'deleted-desc', scroll: 0 } }
  return {
    currentTab: () => state.tab, select: (tab: Tab) => { state.tab = tab },
    filters: (tab: Tab): Readonly<Filters> => state[tab],
    update: (tab: Tab, patch: Partial<Filters>) => { Object.assign(state[tab], patch) },
    remember: (id: string) => { state.lastFocus = id },
    takeFocus: () => { const id = state.lastFocus; state.lastFocus = undefined; return id },
  }
}
const collator = new Intl.Collator('zh-CN', { sensitivity: 'base', numeric: true })
export function sortBoards(rows: Board[], sort: Sort) {
  const dir = sort.endsWith('-asc') ? 1 : -1
  return rows.sort((a, b) => {
    const n = sort.startsWith('name') ? collator.compare(a.title, b.title)
      : sort.startsWith('created') ? a.createdAt - b.createdAt : sort.startsWith('deleted') ? (a.deletedAt ?? 0) - (b.deletedAt ?? 0) : a.updatedAt - b.updatedAt
    return n * dir || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  })
}
export const sortOptions: [Sort, string][] = [['modified-desc','修改时间：最近优先'],['modified-asc','修改时间：最早优先'],
  ['created-desc','创建时间：最近优先'],['created-asc','创建时间：最早优先'],['name-asc','名称：升序'],['name-desc','名称：降序']]
export const trashSort: [Sort, string][] = [['deleted-desc','移入时间：最近优先'],['deleted-asc','移入时间：最早优先'], ...sortOptions]
