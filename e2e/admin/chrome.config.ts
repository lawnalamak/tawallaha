// @ts-nocheck: the repository root type-checks e2e/ even when this package is not installed; Playwright runs these as they are.
/** The same tests in the installed Google Chrome: `npm run e2e:chrome`. */
import base from './playwright.config'

export default { ...base, use: { ...base.use, channel: 'chrome' } }
