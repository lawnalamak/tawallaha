/** Asking a source, the same way for the overview and for the record screens: in time, or not at all. */
const TIMEOUT_MS = 5_000

export async function within<T>(promise: () => Promise<T>, ms = TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('source timed out')), ms) })
  try {
    return await Promise.race([(async () => promise())(), late])
  } finally {
    clearTimeout(timer)
  }
}
