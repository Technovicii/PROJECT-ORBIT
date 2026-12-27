export const currentCanvasKey = 'orbit.shell.canvasActive'
export function setCanvasActive(active: boolean) {
  try {
    if (active) sessionStorage.setItem(currentCanvasKey, '1')
    else sessionStorage.removeItem(currentCanvasKey)
  } catch { /* Navigation also works when session storage is unavailable. */ }
}

const lastBoardKey = 'orbit.canvas.lastBoard'
const lastGenerationKey = 'orbit.canvas.lastBoardGeneration'
export function rememberedGeneration() { try { return sessionStorage.getItem(lastGenerationKey) ?? undefined } catch { return undefined } }
export function lastBoard() { try { return sessionStorage.getItem(lastBoardKey) } catch { return null } }
export function rememberBoard(id: string | null, generation?: string) {
  try {
    if (id === null) { sessionStorage.removeItem(lastBoardKey); sessionStorage.removeItem(lastGenerationKey) }
    else { sessionStorage.setItem(lastBoardKey, id); sessionStorage.setItem(lastGenerationKey, generation ?? '') }
  }
  catch { /* Board selection in this page works without session storage. */ }
}
