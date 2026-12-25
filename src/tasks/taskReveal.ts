/** One explicit notification click. Resolve only after the target is visible and focused. */
export type TaskRevealRequest = { taskId: string; resolve: (found: boolean) => void }
