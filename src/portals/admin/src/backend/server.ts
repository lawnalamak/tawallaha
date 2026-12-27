import { httpApi } from '../api/http.js'
import type { Backend } from './types.js'

/** Default build. There is no demo code in it, so a server outage has nothing to fall back to. */
export const createBackend = (): Backend => ({ api: httpApi() })
