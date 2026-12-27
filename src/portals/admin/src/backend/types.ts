import type { AdminApi, Role } from '../../../../../shared/contracts/admin/index.js'

/** Present only in demo builds. */
export interface DemoControls {
  password: string
  accounts: { email: string; role: Role }[]
  /** Stands in for the authenticator app. */
  code: (challengeId: string) => string | undefined
  /** Stands in for the invitation email. */
  invites: () => { email: string; token: string }[]
  setOffline: (offline: boolean) => void
}

export interface Backend {
  api: AdminApi
  demo?: DemoControls
}
