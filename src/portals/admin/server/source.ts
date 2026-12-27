import { ApiError } from '../../../../shared/contracts/admin/index.js'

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

/** A source that says nothing has ever fed it: that is a missing connection, not a failure. */
export const isNotConnected = (error: unknown) => error instanceof ApiError && error.code === 'not_connected'
