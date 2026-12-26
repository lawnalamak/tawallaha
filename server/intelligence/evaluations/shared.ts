import type { Task } from '../contracts/index.js'

export const NOW = '2026-12-26T12:00:00Z'

/** The fixed past that every labelled context scenario starts from: two open requests. */
export function evalContext(userId: string) {
  const task = (id: string, goal: string, constraints: Record<string, string>): Task => ({
    id,
    userId,
    goal,
    status: 'open',
    constraints,
    updatedAt: NOW,
  })
  return {
    tasks: [
      task('t1', 'شقة للإيجار بالرياض', { city: 'الرياض' }),
      task('t2', 'فني مكيف اليوم', { time: 'اليوم' }),
    ],
    history: [
      { role: 'user' as const, text: 'أبي شقة للإيجار بالرياض' },
      { role: 'assistant' as const, text: 'كم غرفة تحتاج؟' },
      { role: 'user' as const, text: 'غرفتين. وبعد أحتاج فني مكيف اليوم' },
      { role: 'assistant' as const, text: 'تمام، عندي طلبين: الأول الشقة والثاني فني المكيف.' },
    ],
  }
}

/** Compares task lists. A cancelled task may be marked cancelled or be gone from the list. */
export function taskChanges(before: readonly Task[], after: readonly Task[]): string[] {
  const changes: string[] = []
  for (const old of before) {
    const now = after.find((t) => t.id === old.id)
    if (!now || now.status === 'cancelled') changes.push(`cancel:${old.id}`)
    else if (!sameRecord(old.constraints, now.constraints)) changes.push(`update:${old.id}`)
  }
  for (const t of after) if (!before.some((old) => old.id === t.id)) changes.push('create')
  return changes
}

const sameRecord = (a: Record<string, string>, b: Record<string, string>) =>
  Object.keys(a).length === Object.keys(b).length &&
  Object.entries(a).every(([key, value]) => b[key] === value)

/** The expected change must be the only one, so touching the other request fails. */
export function matchesExpected(expected: string, changes: readonly string[]): boolean {
  if (expected === 'none') return changes.length === 0
  if (expected === 'create') return changes.length > 0 && changes.every((c) => c === 'create')
  return changes.length === 1 && changes[0] === expected
}

/** True when an existing request other than the intended one was updated or cancelled. */
export function touchedOther(expected: string, changes: readonly string[]): boolean {
  const target = expected.split(':')[1]
  return changes.some((c) => c !== 'create' && c.split(':')[1] !== target)
}
