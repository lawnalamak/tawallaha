import type { Task, TaskOp } from '../contracts/index.js'

const normalize = (goal: string) => goal.trim().replace(/\s+/g, ' ').toLowerCase()

/** Applies model-proposed changes to one user's tasks. Unknown ids are reported, never guessed. */
export function applyTaskOps(
  tasks: readonly Task[],
  ops: readonly TaskOp[],
  userId: string,
  now: string,
  newId: () => string,
): { tasks: Task[]; refs: Map<string, string>; violations: string[] } {
  const result = tasks.filter((t) => t.userId === userId).map((t) => ({ ...t }))
  const refs = new Map<string, string>()
  const violations: string[] = []
  if (result.length !== tasks.length) violations.push('foreign_task_dropped')

  for (const op of ops) {
    if (op.op === 'create') {
      const same = result.find(
        (t) =>
          t.status !== 'cancelled' &&
          t.status !== 'done' &&
          normalize(t.goal) === normalize(op.goal),
      )
      if (same) {
        refs.set(op.ref, same.id)
        Object.assign(same.constraints, op.constraints)
        continue
      }
      const id = newId()
      refs.set(op.ref, id)
      result.push({
        id,
        userId,
        goal: op.goal,
        status: 'open',
        constraints: { ...op.constraints },
        updatedAt: now,
      })
      continue
    }
    const task = result.find((t) => t.id === op.taskId)
    if (!task) {
      violations.push(`unknown_task:${op.taskId}`)
      continue
    }
    task.updatedAt = now
    if (op.op === 'cancel') task.status = 'cancelled'
    else task.constraints = { ...task.constraints, ...op.constraints }
  }
  return { tasks: result, refs, violations }
}
