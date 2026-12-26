export interface Memory {
  userId: string
  key: string
  value: string
  /** Only what the user said or agreed to is stored. */
  source: 'stated' | 'confirmed'
  expiresAt?: string
}

/** The host implements this over its database. Every call is scoped to one user. */
export interface MemoryStore {
  remember(memory: Memory): Promise<void>
  recall(userId: string, now: string): Promise<Record<string, string>>
  forget(userId: string, key?: string): Promise<void>
}

export function inMemoryStore(): MemoryStore {
  const users = new Map<string, Map<string, Memory>>()
  return {
    async remember(memory) {
      const own = users.get(memory.userId) ?? new Map<string, Memory>()
      users.set(memory.userId, own.set(memory.key, memory))
    },
    async recall(userId, now) {
      const own = users.get(userId)
      if (!own) return {}
      for (const [key, m] of own) {
        if (m.expiresAt && Date.parse(m.expiresAt) <= Date.parse(now)) own.delete(key)
      }
      return Object.fromEntries([...own.values()].map((m) => [m.key, m.value]))
    },
    async forget(userId, key) {
      if (key === undefined) users.delete(userId)
      else users.get(userId)?.delete(key)
    },
  }
}
