/** حساب واحد = Durable Object واحد. كل ما يخص المستخدم هنا، فلا يُقرأ منه إلا بجلسته. */
import {
  PROTOCOL_VERSION,
  type Account,
  type Snapshot,
} from '../../shared/contracts/personal/index.js'
import { ask, empty, fail, json, random, same, sha256, type DoState, type Env } from './env.js'
import { emptyState, type Profile, type State, type Stored } from './state.js'

const SESSIONS = 10
const MESSAGES = 300

export class PersonalAccount {
  constructor(
    private context: DoState,
    private env: Env,
  ) {}

  private get db() {
    return this.context.storage
  }

  async fetch(request: Request) {
    const op = new URL(request.url).pathname.slice(1)
    const body = (await request.json()) as any
    if (op === 'open') return this.open(body)

    const profile = await this.db.get<Profile>('profile')
    const state = profile && (await this.db.get<State>('state'))
    if (!profile || !state) return fail(401, 'auth')
    const hash = await sha256(String(body.secret))
    const session = state.sessions.find((s) => same(s.hash, hash))
    if (!session) return fail(401, 'auth')

    switch (op) {
      case 'snapshot': {
        // لا نكتب في كل استعلام؛ مرة كل عشر دقائق تكفي لـ«آخر ظهور».
        if (Date.now() - Date.parse(session.lastSeen) > 600_000) {
          session.lastSeen = new Date().toISOString()
          await this.db.put('state', state)
        }
        return json(await this.snapshot(profile, state, session.id))
      }
      case 'logout':
        state.sessions = state.sessions.filter((s) => s.id !== session.id)
        await this.db.put('state', state)
        return empty()
      case 'destroy':
        await ask(this.env.GATES, profile.identity, 'forget')
        await ask(this.env.GATES, 'reports', 'inbox.forget', { account: profile.id })
        await this.db.deleteAlarm()
        await this.db.deleteAll()
        return empty()
    }
    return fail(404, 'unknown')
  }

  /** يُستدعى بعد إثبات ملكية البريد أو الرقم فقط. */
  private async open(body: {
    account: string
    identity: string
    emailMasked?: string
    phoneMasked?: string
    device: string
  }) {
    let profile = await this.db.get<Profile>('profile')
    const state = (await this.db.get<State>('state')) ?? emptyState()
    if (!profile) {
      profile = {
        id: body.account,
        identity: body.identity,
        ...(body.emailMasked ? { emailMasked: body.emailMasked } : {}),
        ...(body.phoneMasked ? { phoneMasked: body.phoneMasked } : {}),
      }
      await this.db.put('profile', profile)
    }
    const secret = random()
    const now = new Date().toISOString()
    state.sessions = [
      ...state.sessions.slice(-(SESSIONS - 1)),
      { id: crypto.randomUUID(), hash: await sha256(secret), label: body.device, lastSeen: now },
    ]
    state.revision++
    await this.db.put('state', state)
    return json({ secret, account: publicAccount(profile) })
  }

  private async snapshot(profile: Profile, state: State, current: string): Promise<Snapshot> {
    const stored = await this.db.list<Stored>({ prefix: 'm:', reverse: true, limit: MESSAGES })
    const now = Date.now()
    return {
      protocol: PROTOCOL_VERSION,
      revision: state.revision,
      account: publicAccount(profile),
      messages: [...stored.values()].reverse(),
      requests: state.requests,
      results: state.results,
      offers: state.offers.map((o) =>
        o.state === 'active' && o.validUntil && Date.parse(o.validUntil) < now
          ? { ...o, state: 'expired' as const }
          : o,
      ),
      approvals: state.approvals.map((a) =>
        a.state === 'pending' && a.expiresAt && Date.parse(a.expiresAt) < now
          ? { ...a, state: 'expired' as const }
          : a,
      ),
      appointments: state.appointments,
      reminders: state.reminders,
      memory: state.memory,
      notifications: state.notifications,
      preferences: state.preferences,
      sessions: state.sessions.map(({ hash: _, ...s }) => ({ ...s, current: s.id === current })),
    }
  }
}

export const publicAccount = (p: Profile): Account => ({
  id: p.id,
  verified: true,
  hasWhatsAppHistory: false,
  ...(p.emailMasked ? { emailMasked: p.emailMasked } : {}),
  ...(p.phoneMasked ? { phoneMasked: p.phoneMasked } : {}),
  ...(p.name ? { name: p.name } : {}),
  ...(p.city ? { city: p.city } : {}),
})
