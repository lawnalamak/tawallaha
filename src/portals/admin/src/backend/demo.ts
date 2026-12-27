import { DEMO_PASSWORD, DemoAdminApi } from '../api/demo.js'
import type { Backend } from './types.js'

/** Used only by `--mode demo` and `--mode preview-file` builds, chosen at build time and never at run time. */
export function createBackend(): Backend {
  let offline = false
  const api = new DemoAdminApi({ online: () => navigator.onLine && !offline })
  return {
    api,
    demo: {
      password: DEMO_PASSWORD,
      accounts: api.db.staff.filter((s) => s.active).map(({ email, role }) => ({ email, role })),
      code: (challengeId) => api.demoCode(challengeId),
      invites: () => api.demoInvites(),
      setOffline: (value) => {
        offline = value
      },
    },
  }
}
