/** Where the simulator keeps its made-up data. */
export const STORAGE_KEY = 'tawallaha.partner.sim.v1'

export type Store = { read(): string | null; write(value: string): void }
export const memoryStore = (): Store => {
  let data: string | null = null
  return { read: () => data, write: (v) => void (data = v) }
}
export const browserStore = (): Store => ({
  read() {
    try {
      return localStorage.getItem(STORAGE_KEY)
    } catch {
      return null
    }
  },
  write(value) {
    try {
      localStorage.setItem(STORAGE_KEY, value)
    } catch {
      /* full or blocked: the preview keeps working from memory */
    }
  },
})
