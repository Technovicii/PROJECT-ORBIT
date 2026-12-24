// Read-only single-tab budgets, deliberately lower than the 100 MiB import contract.
// An outer gzip original must first be verified/decoded; separately cap a selected
// member and all real output across this browser session. Ordinary text can exceed
// 200:1, so a refusal here always leaves original ZIP download available.
export const ZIP_LIMITS = {
  archiveBytes: 32 * 1024 ** 2, directoryBytes: 2 * 1024 ** 2, entries: 1000,
  treeNodes: 2500, pathBytes: 1024, depth: 16, memberBytes: 16 * 1024 ** 2,
  sessionBytes: 64 * 1024 ** 2, ratio: 200, operationMs: 30_000, attempts: 256,
} as const
