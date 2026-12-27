/**
 * Tells the server that a person is at the screen. The console asks for things on its own all day, so a request
 * alone says nothing: the first one answered after real input carries a mark, and only that renews the idle limit.
 */
export function createActivity() {
  let last = 0
  let told = 0
  return {
    note: (at = Date.now()) => { last = at },
    /** The time of the input not yet reported, or 0. */
    pending: () => (last > told ? last : 0),
    reported: (at: number) => { told = Math.max(told, at) },
  }
}
export type Activity = ReturnType<typeof createActivity>
/** The one the sign-in gate writes to and the client reads from. */
export const activity = createActivity()
