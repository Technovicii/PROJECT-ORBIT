import type { TaskDraft } from './taskModel.ts'

export class TaskInputError extends Error {
  override name = 'TaskInputError'
  readonly field: keyof TaskDraft

  constructor(field: keyof TaskDraft, message: string) {
    super(message)
    this.field = field
  }
}
