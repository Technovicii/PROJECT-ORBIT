import { interactionNow, persistView } from './storage'
import { createViewQueue, type StatusListener } from './viewQueue'
export type { SaveStatus, ViewSaver } from './viewQueue'

export function createViewSaver(boardId: string, onStatus: StatusListener) {
  return createViewQueue(interactionNow, (view, stamp) => persistView(boardId, view, stamp), onStatus)
}
