// What a read source answers for requests and people (docs/portals/admin/READ_BINDING.md, section 1-c): one page, or
// the overview's numbers already counted. The checks that stand for the other side build their replies with these.
export const page = (rows) => ({
  rows,
  asOf: Date.now(),
  since: 0,
  total: rows.length,
  fields: [...new Set(rows.flatMap((row) => Object.keys(row)))],
  dated: ['createdAt', 'completedAt'],
})

const PERIOD = {
  created: 0, cancelled: 0, closed: 0, succeeded: 0, responseMs: 0, responses: 0, offers: 0,
  users: 0, conversations: 0, completed: 0, completionMs: 0, completions: 0,
}
const figures = (tally) => ({ asOf: Date.now(), since: 0, tally })

/** One new request, created in the period shown. */
export const requestFigures = () =>
  figures({
    total: 1, open: 1, stuck: 0, undated: 0, anonymous: 0, unfinished: 0, offerless: 1, answered: 0,
    current: { ...PERIOD, created: 1 }, previous: PERIOD, days: [], mix: { new: 1 },
  })

/** One person, new in the period shown. */
export const userFigures = () => figures({ total: 1, undated: 0, current: 1, previous: 0 })
