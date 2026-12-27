import { localModule } from '../laboratory/lazyModule'

export class CanvasLoadError extends Error {}

// Keep Vite stylesheet recovery across mounts, but never share React.lazy's
// cached rejection between the failed screen and the user's next attempt.
export function canvasModule<T>(importer: () => Promise<T>) {
  const load = localModule(importer)
  return async () => {
    try { return await load() }
    catch (cause) { throw new CanvasLoadError('Canvas module load failed', { cause }) }
  }
}
