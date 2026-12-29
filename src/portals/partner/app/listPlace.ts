/**
 * Where the request list was left, so that coming back from a request finds the same filters, length
 * and place. Held in memory for one signed-in account and handed to no other.
 */
export type ListPlace = { account: string; hash: string; limit: number; y: number; returning: boolean }

let place: ListPlace | null = null

export const listPlace = (account: string) => (place?.account === account ? place : null)

export function leaveList(account: string, hash: string, limit: number, y: number) {
  place = { account, hash, limit, y, returning: true }
}

/** Another page was visited, so the next visit to the list is a fresh one. */
export function forgetList() {
  place = null
}
