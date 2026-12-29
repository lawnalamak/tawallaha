/**
 * Who is listening for new data. A listener is also called on a timer, so a screen that is open
 * keeps up with the server.
 */
export type Changes = { changed(): void; subscribe(listener: () => void): () => void }

export function changes(pollMs: number): Changes {
  const listeners = new Set<() => void>()
  return {
    changed: () => listeners.forEach((listener) => listener()),
    subscribe(listener) {
      listeners.add(listener)
      const timer = setInterval(listener, pollMs)
      return () => {
        listeners.delete(listener)
        clearInterval(timer)
      }
    },
  }
}
