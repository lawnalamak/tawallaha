/** Appointments are agreed in Riyadh time whatever the device is set to (no daylight saving). */
const OFFSET = 3 * 3_600_000
export const toLocalInput = (ms: number) => new Date(ms + OFFSET).toISOString().slice(0, 16)
export function fromLocalInput(value: string) {
  const ms = Date.parse(`${value}:00+03:00`)
  return Number.isNaN(ms) ? new Date(0).toISOString() : new Date(ms).toISOString()
}
