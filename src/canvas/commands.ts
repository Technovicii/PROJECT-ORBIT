import { CanvasConflictError, type Board } from './model'
import { checkedChanges, nodeEqual, orderNodes, type CanvasNode, type NodeChange } from './nodes'
import { commitScene, type CanvasScene, type SceneMutation } from './storage'

export const maxHistory = 100
export interface SceneState extends CanvasScene {
  canUndo: boolean
  canRedo: boolean
  busy: boolean
  error: unknown | null
}
interface Plan {
  mutation: SceneMutation
  undo: NodeChange[][]
  redo: NodeChange[][]
  expected: string
}
const cloneNode = (node: CanvasNode | null) => node ? { ...node } : null
function cloneChanges(changes: NodeChange[]): NodeChange[] {
  return changes.map(({before,after}) => ({ before: cloneNode(before), after: cloneNode(after) }))
}
function historyAssets(...histories: NodeChange[][][]): string[] {
  const refs = new Set<string>()
  for (const history of histories) for (const step of history) for (const {before,after} of step) {
    if (before?.kind === 'image') refs.add(before.assetId)
    if (after?.kind === 'image') refs.add(after.assetId)
  }
  return [...refs]
}

/** One session per open board. Only one in-flight command is allowed; UI is
 * synchronously notified of busy/error and can offer retry or explicit discard.
 * A failed write never changes scene data/history or reinterprets user input
 * against a newer board revision.
 */
export function createSceneSession(initial: CanvasScene, onState?: (state: SceneState) => void) {
  let board = { ...initial.board }
  const records = new Map(initial.nodes.map(node => [node.id, { ...node }]))
  let undoSteps: NodeChange[][] = [], redoSteps: NodeChange[][] = []
  let pending: Plan | null = null, busy = false, error: unknown = null, disposed = false

  function snapshot(): SceneState {
    return {
      board: { ...board },
      nodes: [...records.values()].sort(orderNodes).map(node => ({ ...node })),
      canUndo: undoSteps.length > 0,
      canRedo: redoSteps.length > 0,
      busy,
      error,
    }
  }
  function notify() { if (!disposed) onState?.(snapshot()) }
  function currentMatches(a: CanvasNode | null, b: CanvasNode | null) {
    return a && b ? nodeEqual(a, b) : a === b
  }
  function planHistory(step: NodeChange[], inverse: boolean): NodeChange[] {
    return step.map(({before,after}) => {
      const expected = inverse ? after : before, target = inverse ? before : after
      const id = (before ?? after)!.id
      const current = records.get(id) ?? null
      if (!currentMatches(current, expected && current ? { ...expected, revision: current.revision } : expected))
        throw new CanvasConflictError()
      return { before: cloneNode(current), after: cloneNode(target) }
    })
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
      const receipt = await commitScene(board.id, plan.expected, plan.mutation, historyAssets(plan.undo, plan.redo))
      // A caller may unmount while a transaction is in flight (forcibly closed
      // browser/page). Do not deliver a late scene to another board.
      board = receipt.board
      for (const {before,after} of receipt.changes) {
        if (after) records.set(after.id, after)
        else if (before) records.delete(before.id)
      }
      undoSteps = plan.undo; redoSteps = plan.redo
      pending = null; error = null
      return true
    } catch (reason) {
      error = reason
      return false
    } finally { busy = false; notify() }
  }

  return {
    snapshot,
    busy: () => busy,
    dirty: () => !!pending || busy,
    async execute(mutation: SceneMutation): Promise<boolean> {
      if (!allowed()) return false
      try {
        const changes = cloneChanges(checkedChanges(board.id, mutation.changes))
        for (const {before,after} of changes) {
          const id = (before ?? after)!.id
          if (!currentMatches(records.get(id) ?? null, before)) throw new CanvasConflictError()
        }
        const meaningful = changes.filter(({before,after})=> !(before && after && nodeEqual(before,after)))
        if (!meaningful.length) return true
        return await perform({
          expected: board.revision,
          mutation: { changes: meaningful, assets: mutation.assets?.map(a => ({ ...a })) },
          undo: [...undoSteps, meaningful].slice(-maxHistory), redo: [],
        })
      } catch (reason) { return fail(reason) }
    },
    async undo(): Promise<boolean> {
      if (!allowed() || !undoSteps.length) return false
      try {
        const step = undoSteps.at(-1)!
        return await perform({
          expected: board.revision,
          mutation: { changes: planHistory(step, true) },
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
          mutation: { changes: planHistory(step, false) },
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
      if (!allowed() || next.id !== board.id || typeof next.revision !== 'string' || next.updatedAt < board.updatedAt) return false
      board = { ...next }
      notify()
      return true
    },
    dispose() { disposed = true },
  }
}
export type SceneSession = ReturnType<typeof createSceneSession>
