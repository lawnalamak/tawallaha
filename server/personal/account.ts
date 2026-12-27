/** حساب واحد = Durable Object واحد. كل ما يخص المستخدم هنا، فلا يُقرأ منه إلا بجلسته. */
import {
  PROTOCOL_VERSION,
  type Account,
  type Command,
  type Snapshot,
} from '../../shared/contracts/personal/index.js'
import { answer, prepare, settle } from './chat.js'
import { apply, Rejected, type Context, type Report } from './commands.js'
import { ask, empty, fail, json, random, same, sha256, type DoState, type Env } from './env.js'
import { saveFile, serveFile } from './files.js'
import { canMail, sendMail } from './mail.js'
import { messages } from './records.js'
import { fire, nextDue } from './reminders.js'
import { emptyState, type Profile, type State } from './state.js'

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
    // رفع الملف بايتات خام، وبياناته في ترويسات داخلية.
    const header = (name: string) => decodeURIComponent(request.headers.get('x-' + name) ?? '')
    const bytes = op === 'upload' ? new Uint8Array(await request.arrayBuffer()) : null
    const body = bytes
      ? { secret: header('secret'), account: header('account') }
      : ((await request.json()) as any)
    if (op === 'open') return this.open(body)

    // البصمة قبل القراءة، حتى لا يتداخل طلب آخر بين القراءة والكتابة.
    const hash = await sha256(String(body.secret))
    const profile = await this.db.get<Profile>('profile')
    const state = profile && (await this.db.get<State>('state'))
    if (!profile || !state) return fail(401, 'auth')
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
      case 'upload':
        if (body.account !== profile.id) return fail(409, 'identity')
        return saveFile(this.db, header('id'), header('name'), header('mime'), bytes!)
      case 'file':
        return serveFile(this.db, String(body.id))
      case 'command':
        if (body.account !== profile.id) return fail(409, 'identity')
        return this.command(profile, state, session.id, body.command as Command)
      case 'logout':
        // خروج مؤجل أو تبويب متأخر لا ينهي جلسة حساب آخر.
        if (body.account !== profile.id) return fail(409, 'identity')
        state.sessions = state.sessions.filter((s) => s.id !== session.id)
        await this.db.put('state', state)
        return empty()
      case 'destroy':
        if (body.account !== profile.id) return fail(409, 'identity')
        await ask(this.env.GATES, profile.identity, 'forget')
        await ask(this.env.GATES, 'reports', 'inbox.forget', { account: profile.id })
        await this.db.deleteAlarm()
        await this.db.deleteAll()
        return empty()
    }
    return fail(404, 'unknown')
  }

  private async command(profile: Profile, state: State, current: string, command: Command) {
    const context: Context = {
      db: this.db,
      profile,
      state,
      perHour: Number(this.env.MESSAGES_PER_HOUR) || 60,
    }
    if (!state.done.includes(command.id)) {
      try {
        await apply(context, command)
      } catch (error) {
        if (error instanceof Rejected) return fail(error.status, error.reason)
        throw error
      }
      state.done = [...state.done.slice(-499), command.id]
      state.revision++
      await this.db.put('state', state)
      await this.schedule(state)
      if (context.report) await this.report(profile.id, context.report)
    }
    return json(await this.snapshot(profile, state, current))
  }

  private async report(account: string, report: Report) {
    const entry = { ...report, account, at: new Date().toISOString() }
    await ask(this.env.GATES, 'reports', 'inbox.add', entry)
    if (this.env.REPORT_EMAIL && canMail(this.env))
      await sendMail(
        this.env,
        this.env.REPORT_EMAIL,
        'تطبيق تولاها: ' + (report.kind === 'rating' ? 'تقييم' : 'بلاغ'),
        JSON.stringify(entry, null, 2),
      )
  }

  /** منبّه واحد للحساب: الآن إن كان هناك رد منتظر، وإلا أقرب تذكير. */
  private async schedule(state: State) {
    const at = state.queue.length ? Date.now() : nextDue(state)
    if (Number.isFinite(at)) await this.db.setAlarm(Math.max(at, Date.now()))
  }

  async alarm() {
    let state = await this.db.get<State>('state')
    if (!state) return
    if (await fire(this.db, state)) {
      state.revision++
      await this.db.put('state', state)
    }
    const job = state.queue[0]
    if (job) {
      const input = await prepare(this.db, state, job)
      const thought = await answer(this.env, this.db, input)
      // أثناء انتظار النموذج قد يُحذف الحساب أو تتغير حالته.
      state = await this.db.get<State>('state')
      if (!state) return
      const current = state.queue.find((j) => j.id === job.id)
      if (current) {
        if (await settle(this.db, state, current, input.tasks, thought)) {
          state.queue = state.queue.filter((j) => j.id !== job.id)
          state.revision++
        }
        await this.db.put('state', state)
        if (state.queue[0]?.id === job.id) return this.db.setAlarm(Date.now() + 1500)
      }
    }
    await this.schedule(state)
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
    const stored = await messages(this.db, MESSAGES)
    const now = Date.now()
    return {
      protocol: PROTOCOL_VERSION,
      revision: state.revision,
      account: publicAccount(profile),
      messages: stored.map(([, { context: _, ...message }]) => message),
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
