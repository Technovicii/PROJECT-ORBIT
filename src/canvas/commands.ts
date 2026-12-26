import { CanvasConflictError, CanvasError, type Board } from './model'
import { checkedChanges, cloneCanvasNode, nodeEqual, orderNodes, type CanvasNode, type NodeChange } from './nodes'
import { checkedEdgeChanges, edgeEqual, edgeNodeIds, orderEdges, type CanvasEdge, type EdgeChange } from './edges'
import { checkedGroupChanges, groupEqual, type CanvasGroup, type GroupChange } from './groups'
import { commitScene, type CanvasScene, type SceneMutation } from './storage'

export const maxHistory = 100
// Budget the exact encoded deltas, not an assumed size per object or stroke.
// JS heap, IndexedDB overhead and currently displayed artwork are distinct.
export const maxHistoryBytes = 16 * 1024 * 1024
export interface SceneState extends CanvasScene {
  canUndo: boolean
  canRedo: boolean
  busy: boolean
  error: unknown | null
}
interface Step { changes:NodeChange[]; edgeChanges:EdgeChange[]; groupChanges:GroupChange[] }
interface Plan {
  mutation: SceneMutation
  undo: Step[]
  redo: Step[]
  expected: string
  fresh?: boolean
}
const encoder = new TextEncoder()
const measured = new WeakMap<Step,number>()
const emptyDeltaBytes=encoder.encode('{"changes":[],"edgeChanges":[],"groupChanges":[]}').byteLength
const budgetError=()=>new CanvasError('此操作超出单步撤销容量，请取消本次操作并分批处理；未修改画布。')
function byteSize(step:Step,limit=maxHistoryBytes):number {
  const known=measured.get(step)
  if(known!==undefined)return known
  // Encode one delta row at a time. Never construct a giant JSON string for a
  // batch that already exceeds the cap; brackets, field names and commas count.
  let bytes=emptyDeltaBytes
  for(const rows of [step.changes,step.edgeChanges,step.groupChanges]){
    for(let i=0;i<rows.length;i++){
      bytes+=encoder.encode(JSON.stringify(rows[i])).byteLength+(i?1:0)
      if(bytes>limit)throw budgetError()
    }
  }
  measured.set(step,bytes)
  return bytes
}
function appendBounded(history:Step[],next:Step,budget:number) {
  let bytes=byteSize(next,budget)
  if(bytes>budget)throw budgetError()
  let first=history.length
  while(first>0 && history.length-first+1<maxHistory && bytes+byteSize(history[first-1])<=budget) {
    bytes+=byteSize(history[--first])
  }
  return [...history.slice(first),next]
}
const cloneNode = (node: CanvasNode | null) => node ? cloneCanvasNode(node) : null
const cloneEdge = (edge:CanvasEdge|null) => edge?{...edge,from:{...edge.from},to:{...edge.to}}:null
function cloneChanges(changes: NodeChange[]): NodeChange[] {
  return changes.map(({before,after}) => ({ before: cloneNode(before), after: cloneNode(after) }))
}
function cloneEdgeChanges(changes:EdgeChange[]):EdgeChange[]{
  return changes.map(({before,after})=>({before:cloneEdge(before),after:cloneEdge(after)}))
}
const cloneGroup = (g:CanvasGroup|null) => g?{...g}:null
const cloneGroupChanges = (changes:GroupChange[]) => changes.map(({before,after})=>({before:cloneGroup(before),after:cloneGroup(after)}))
function historyAssets(...histories: Step[][]): string[] {
  const refs = new Set<string>()
  for (const history of histories) for (const step of history) for (const {before,after} of step.changes) {
    if (before?.kind === 'image') refs.add(before.assetId)
    if (after?.kind === 'image') refs.add(after.assetId)
  }
  return [...refs]
}
function matches<T>(a:T|null,b:T|null,equal:(a:T,b:T)=>boolean){return a&&b?equal(a,b):a===b}

/** One session per open board, with atomic object and edge history. Failed
 * commits preserve the same board revision, the original command and history.
 */
export function createSceneSession(initial: CanvasScene, onState?: (state: SceneState) => void, historyBudget=maxHistoryBytes) {
  if(!Number.isSafeInteger(historyBudget) || historyBudget<1 || historyBudget>maxHistoryBytes)
    throw new CanvasError('撤销容量设置无效。')
  let board = { ...initial.board }
  const records = new Map(initial.nodes.map(node => [node.id, cloneCanvasNode(node)]))
  const connections = new Map(initial.edges.map(edge=>[edge.id,cloneEdge(edge)!]))
  const groups = new Map((initial.groups??[]).map(g=>[g.id,{...g}]))
  let undoSteps: Step[] = [], redoSteps: Step[] = []
  let pending: Plan | null = null, busy = false, error: unknown = null, disposed = false

  function snapshot(): SceneState {
    return {
      board: { ...board },
      nodes: [...records.values()].sort(orderNodes).map(node => ({ ...node })),
      edges: [...connections.values()].sort(orderEdges).map(edge=>cloneEdge(edge)!),
      groups: [...groups.values()].map(g=>({...g})),
      canUndo: undoSteps.length > 0,
      canRedo: redoSteps.length > 0,
      busy,
      error,
    }
  }
  function notify() { if (!disposed) onState?.(snapshot()) }
  function planHistory(step: Step, inverse: boolean): Step {
    const changes=step.changes.map(({before,after}) => {
      const expected = inverse ? after : before, target = inverse ? before : after
      const id = (before ?? after)!.id
      const current = records.get(id) ?? null
      if (!matches(current, expected && current ? { ...expected, revision: current.revision } : expected,nodeEqual))
        throw new CanvasConflictError()
      return { before: cloneNode(current), after: cloneNode(target) }
    })
    const edgeChanges=step.edgeChanges.map(({before,after})=>{
      const expected=inverse?after:before,target=inverse?before:after
      const current=connections.get((before??after)!.id)??null
      if(!matches(current,expected&&current?{...expected,revision:current.revision}:expected,edgeEqual))throw new CanvasConflictError()
      return {before:cloneEdge(current),after:cloneEdge(target)}
    })
    const groupChanges=step.groupChanges.map(({before,after})=>{
      const expected=inverse?after:before,target=inverse?before:after
      const current=groups.get((before??after)!.id)??null
      if(!matches(current,expected&&current?{...expected,revision:current.revision}:expected,groupEqual))throw new CanvasConflictError()
      return {before:cloneGroup(current),after:cloneGroup(target)}
    })
    return {changes,edgeChanges,groupChanges}
  }
  function allowed() { return !busy && !pending && !error && !disposed }
  function fail(reason: unknown) {
    error = reason
    notify()
    return false
  }
  async function perform(plan: Plan): Promise<boolean> {
    pending = plan; error = null; busy = true; notify()
    try {
      let prospectiveUndo=plan.undo
      const receipt=await commitScene(board.id,plan.expected,plan.mutation,delta=>{
        // Storage may emit additional valid deltas, e.g. a remaining member and
        // group on erase. Charge this authoritative step and retain only assets
        // reachable from the final history. Rollback leaves history untouched.
        if(plan.fresh){
          const step={...delta,changes:cloneChanges(delta.changes)}
          prospectiveUndo=appendBounded(plan.undo,step,historyBudget)
        }
        return historyAssets(prospectiveUndo,plan.redo)
      })
      // If the browser unloads or the editor unmounts, never deliver an old
      // callback to the newly selected board.
      if (disposed) return false
      board = receipt.board
      for (const {before,after} of receipt.changes) {
        if (after) records.set(after.id, cloneCanvasNode(after))
        else if (before) records.delete(before.id)
      }
      for(const {before,after} of receipt.edgeChanges){
        if(after)connections.set(after.id,after)
        else if(before)connections.delete(before.id)
      }
      for(const {before,after} of receipt.groupChanges){
        if(after)groups.set(after.id,after)
        else if(before)groups.delete(before.id)
      }
      // For a new action, the durable receipt is the history source, including
      // incidental deletions generated by storage. Undo/redo retain the original
      // before/after values and obtain fresh revisions on each replay.
      undoSteps=prospectiveUndo
      redoSteps = plan.redo
      pending = null; error = null
      return true
    } catch (reason) {
      error = reason
      return false
    } finally { busy = false; notify() }
  }

  return {
    snapshot,
    historyUsage:()=>({
      bytes:[...undoSteps,...redoSteps].reduce((sum,s)=>sum+byteSize(s),0),
      budget:historyBudget,undo:undoSteps.length,redo:redoSteps.length,
    }),
    busy: () => busy,
    dirty: () => !!pending || busy,
    async execute(mutation: SceneMutation): Promise<boolean> {
      if (!allowed()) return false
      try {
        const changes = mutation.changes.length?cloneChanges(checkedChanges(board.id, mutation.changes)):[]
        const edgeChanges=cloneEdgeChanges(checkedEdgeChanges(board.id,mutation.edgeChanges??[]))
        const groupChanges=cloneGroupChanges(checkedGroupChanges(board.id,mutation.groupChanges??[]))
        for(const {before,after} of groupChanges){
          const id=(before??after)!.id
          if(!matches(groups.get(id)??null,before,groupEqual))throw new CanvasConflictError()
        }
        for (const {before,after} of changes) {
          const id = (before ?? after)!.id
          if (!matches(records.get(id) ?? null, before,nodeEqual)) throw new CanvasConflictError()
        }
        for(const {before,after} of edgeChanges){
          const id=(before??after)!.id
          if(!matches(connections.get(id)??null,before,edgeEqual))throw new CanvasConflictError()
        }
        // Include incident edges in optimistic history, but storage independently
        // enforces the same invariant and returns the authoritative receipt.
        const removed=new Set(changes.flatMap(c=>c.before&&!c.after?[c.before.id]:[]))
        const touched=new Set(edgeChanges.map(c=>(c.before??c.after)!.id))
        for(const edge of connections.values())if(!touched.has(edge.id)&&edgeNodeIds(edge).some(n=>removed.has(n)))
          edgeChanges.push({before:cloneEdge(edge),after:null})
        const step:Step={
          changes:changes.filter(({before,after})=>!(before&&after&&nodeEqual(before,after))),
          edgeChanges:edgeChanges.filter(({before,after})=>!(before&&after&&edgeEqual(before,after))),
          groupChanges:groupChanges.filter(({before,after})=>!(before&&after&&groupEqual(before,after))),
        }
        if(!step.changes.length&&!step.edgeChanges.length&&!step.groupChanges.length)return true
        return await perform({
          expected: board.revision,
          mutation: { ...step, assets: mutation.assets?.map(a => ({ ...a })) },
          undo: undoSteps, redo: [], fresh:true,
        })
      } catch (reason) { return fail(reason) }
    },
    async undo(): Promise<boolean> {
      if (!allowed() || !undoSteps.length) return false
      try {
        const step = undoSteps.at(-1)!
        return await perform({
          expected: board.revision,
          mutation: planHistory(step, true),
          undo: undoSteps.slice(0,-1), redo: [...redoSteps, step],
        })
      } catch (reason) { return fail(reason) }
    },
    async redo(): Promise<boolean> {
      if (!allowed() || !redoSteps.length) return false
      try {
        const step = redoSteps.at(-1)!
        return await perform({
          expected: board.revision,
          mutation: planHistory(step, false),
          undo: [...undoSteps, step].slice(-maxHistory), redo: redoSteps.slice(0,-1),
        })
      } catch (reason) { return fail(reason) }
    },
    async retry(): Promise<boolean> { return !busy && pending && !disposed ? perform(pending) : false },
    discard(): boolean {
      if (busy || disposed) return false
      pending = null; error = null; notify()
      return true
    },
    adoptBoard(next: Board): boolean {
      if (!allowed() || next.id !== board.id || next.deletedAt !== undefined || next.lifecycle !== initial.board.lifecycle || (next.contentRevision??next.revision)!==(board.contentRevision??board.revision) || typeof next.revision !== 'string' || next.updatedAt < board.updatedAt) return false
      board = { ...next }
      notify()
      return true
    },
    dispose() { disposed = true; records.clear(); connections.clear(); groups.clear(); undoSteps = []; redoSteps = []; pending = null },
  }
}
export type SceneSession = ReturnType<typeof createSceneSession>
