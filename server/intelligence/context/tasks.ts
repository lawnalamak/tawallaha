import type { Task, TaskOp } from '../contracts/index.js'

const normalize = (goal: string) => goal.trim().replace(/\s+/g, ' ').toLowerCase()

/** The open task that a "create" with this goal would be merged into. */
export const sameOpenTask = (tasks: readonly Task[], goal: string) =>
  tasks.find(
    (t) => t.status !== 'cancelled' && t.status !== 'done' && normalize(t.goal) === normalize(goal),
  )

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
      const same = sameOpenTask(result, op.goal)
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
    if (task.status === 'done' || task.status === 'cancelled') {
      violations.push(`closed_task:${op.taskId}`)
      continue
    }
    task.updatedAt = now
    if (op.op === 'cancel') task.status = 'cancelled'
    else task.constraints = { ...task.constraints, ...op.constraints }
  }
  return { tasks: result, refs, violations }
}
