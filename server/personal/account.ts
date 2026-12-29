import { overview, remember } from './admin-read.js'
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
import {
  flushRetired,
  hasRetired,
  invite,
  refreshOffers,
  removeGroups,
  retireQuotes,
} from './partners.js'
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
    if (op === 'admin-contact') {
      const profile = await this.db.get<Profile>('profile')
      if (!profile || profile.reviewer) return json(null)
      const record = await ask<{ value?: string }>(this.env.GATES, 'admin-contact/' + profile.id, 'record.get')
      const verified = record.value && profile.phoneMasked?.endsWith(record.value.slice(-4))
      return json({ name: profile.name || '', phone: verified ? record.value : profile.phoneMasked || '' })
    }
    if (op === 'admin-index') return this.context.blockConcurrencyWhile(async () => {
      const profile = await this.db.get<Profile>('profile')
      const state = profile && !profile.reviewer && await this.db.get<State>('state')
      if (profile && state && Number.isSafeInteger(body.at) && body.at > 0 && body.at <= Date.now()) {
        const summary = await overview(profile,state)
        if (summary) await ask(this.env.GATES,'admin-active-v1','directory.restore',{id:profile.id,user:summary.user,at:body.at})
      }
      return json({})
    })
    if (op === 'admin-summary') {
      const profile = await this.db.get<Profile>('profile')
      const state = profile && !profile.reviewer && await this.db.get<State>('state')
      return json(profile && state ? await overview(profile, state) : null)
    }
    if (op === 'open') return this.open(body)

    // For operations crossing a binding, serialize only this account and re-read
    // its current session inside the input gate.
    if (op === 'destroy' || op === 'command')
      return this.context.blockConcurrencyWhile(async () => {
        try {
          return await this.authorized(op, body, bytes, header)
        } catch {
          return fail(503, 'unavailable')
        }
      })
    return this.authorized(op, body, bytes, header)
  }

  private async authorized(
    op: string,
    body: any,
    bytes: Uint8Array | null,
    header: (name: string) => string,
  ): Promise<Response> {
    // البصمة قبل القراءة، حتى لا يتداخل طلب آخر بين القراءة والكتابة.
    const hash = await sha256(String(body.secret))
    const profile = await this.db.get<Profile>('profile')
    const state = profile && (await this.db.get<State>('state'))
    if (!profile || !state) return fail(401, 'auth')
    const session = state.sessions.find((s) => same(s.hash, hash))
    if (!session) return fail(401, 'auth')
    if (op === 'snapshot') this.noteActive(profile, state)

    switch (op) {
      case 'canLink':
        return profile.reviewer || profile.phoneMasked || !profile.emailMasked
          ? fail(422, 'whatsapp_unavailable')
          : empty()
      case 'attach':
        return this.context.blockConcurrencyWhile(async () => {
          const current = await this.db.get<Profile>('profile')
          const latest = await this.db.get<State>('state')
          if (
            !current ||
            !latest?.sessions.some((s) => same(s.hash, hash)) ||
            current.reviewer ||
            !current.emailMasked ||
            current.phoneMasked ||
            (current.phoneIdentity && current.phoneIdentity !== body.identity)
          )
            return json({ state: 'conflict' })
          // Record the reservation before claiming it, so deletion can always release it.
          current.phoneIdentity = body.identity
          await this.db.put('profile', current)
          const claimed = await ask<{ ok: boolean }>(this.env.GATES, body.identity, 'claim', {
            account: current.id,
          })
          if (!claimed.ok) {
            delete current.phoneIdentity
            await this.db.put('profile', current)
            return json({ state: 'conflict' })
          }
          current.phoneMasked = body.phoneMasked
          await this.notePhone(current, body.verifiedPhone)
          latest.revision++
          await this.db.put('profile', current)
          await this.db.put('state', latest)
          this.noteActive(current, latest, true)
          return json({ state: 'verified', account: publicAccount(current) })
        })
      case 'snapshot': {
        // لا نكتب في كل استعلام؛ مرة كل عشر دقائق تكفي لـ«آخر ظهور».
        if (Date.now() - Date.parse(session.lastSeen) > 600_000) {
          session.lastSeen = new Date().toISOString()
          await this.db.put('state', state)
        }
        if (state.groups?.length || state.quotesUnavailable) {
          return this.context.blockConcurrencyWhile(async () => {
            const latest = await this.db.get<State>('state')
            if (!latest?.sessions.some((s) => s.id === session.id)) return fail(401, 'auth')
            let changed = false
            try {
              changed = (await refreshOffers(this.env, latest)) || !!latest.quotesUnavailable
              delete latest.quotesUnavailable
            } catch {
              changed = !latest.quotesUnavailable
              latest.quotesUnavailable = true
              console.warn('quotes_refresh_unavailable')
            }
            if (changed) {
              latest.revision++
              await this.db.put('state', latest)
            }
            return json(await this.snapshot(profile, latest, session.id))
          })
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
        await removeGroups(this.env, state)
        await ask(this.env.GATES, 'admin-contact/' + profile.id, 'record.delete')
        if (profile.phoneIdentity)
          await ask(this.env.GATES, profile.phoneIdentity, 'forget', { account: profile.id })
        await ask(this.env.GATES, profile.identity, 'forget', { account: profile.id })
        await ask(this.env.GATES, 'reports', 'inbox.forget', { account: profile.id })
        await this.publishing
        await remember(this.env, profile, state, true)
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
        if (command.type === 'request.quotes') {
          if (profile.reviewer || !this.env.PARTNERS) throw new Rejected('unavailable')
          await invite(this.env, state, command, () => this.db.put('state', state))
        } else {
          await apply(context, command)
          if (
            command.type === 'request.edit' ||
            command.type === 'request.cancel' ||
            command.type === 'request.pause'
          ) {
            retireQuotes(state, command.requestId)
            await this.syncRetired(state)
          }
        }
      } catch (error) {
        if (error instanceof Rejected) return fail(error.status, error.reason)
        throw error
      }
      state.done = [...state.done.slice(-499), command.id]
      state.revision++
      await this.db.put('state', state)
      await this.schedule(state)
      this.noteActive(profile, state, true)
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

  private async syncRetired(state: State) {
    try {
      return await flushRetired(this.env, state)
    } catch {
      // Keep the retired batch for a later retry. No detail is re-shared.
      console.warn('quotes_withdrawal_pending')
      return false
    }
  }

  /** منبّه واحد للحساب: الآن إن كان هناك رد منتظر، وإلا أقرب تذكير. */
  private async schedule(state: State) {
    const retry = hasRetired(state) ? Date.now() + 60000 : Infinity
    const at = state.queue.length ? Date.now() : Math.min(nextDue(state), retry)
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
        if (await settle(this.db, state, current, input.tasks, thought, input.scope)) {
          state.queue = state.queue.filter((j) => j.id !== job.id)
          // The request history is bounded. Withdraw invitations for evicted requests too.
          for (const group of state.groups ?? [])
            if (!state.requests.some((r) => r.id === group.requestId && r.status !== 'cancelled'))
              retireQuotes(state, group.requestId)
          state.revision++
        }
        await this.db.put('state', state)
        if (state.queue[0]?.id === job.id) return this.db.setAlarm(Date.now() + 1500)
      }
    }
    if (hasRetired(state)) {
      await this.context.blockConcurrencyWhile(async () => {
        const current = await this.db.get<State>('state')
        if (!current) return
        if (await this.syncRetired(current)) await this.db.put('state', current)
        await this.schedule(current)
      })
    } else await this.schedule(state)
  }

  /** يُستدعى بعد إثبات ملكية البريد أو الرقم فقط. */
  private notedAt = 0
  private publishing = Promise.resolve()
  private noteActive(profile: Profile, state:State, force = false) {
    if (profile.reviewer || (!force && Date.now() - this.notedAt < 300_000)) return
    this.notedAt = Date.now()
    this.publishing = this.publishing.then(() => remember(this.env, profile, state))
      .then(() => {}, () => { this.notedAt = 0 })
    this.context.waitUntil?.(this.publishing)
  }

  // Only the confirmed sign-in flow supplies this value. Never put it into a snapshot.
  private async notePhone(profile: Profile, phone?: string) {
    if (profile.reviewer || !phone || !/^\+?[1-9]\d{6,14}$/.test(phone)) return
    if ((profile.phoneIdentity ?? profile.identity) !== 'phone:' + (await sha256('phone:' + phone)).slice(0,32)) return
    await ask(this.env.GATES, 'admin-contact/' + profile.id, 'record.put', {
      value: '+' + phone.replace(/^\+/, ''), ttl: 86400000,
    }).catch(() => undefined)
  }

  private async open(body: {
    verifiedPhone?: string
    account: string
    identity: string
    reviewer?: boolean
    emailMasked?: string
    phoneMasked?: string
    device: string
  }) {
    const secret = random()
    const hash = await sha256(secret)
    let profile = await this.db.get<Profile>('profile')
    const state = (await this.db.get<State>('state')) ?? emptyState()
    if (!profile) {
      profile = {
        id: body.account,
        registeredAt: Date.now(),
        identity: body.identity,
        ...(body.emailMasked ? { emailMasked: body.emailMasked } : {}),
        ...(body.phoneMasked ? { phoneMasked: body.phoneMasked } : {}),
      }
      await this.db.put('profile', profile)
    }
    if (body.reviewer && !profile.reviewer) {
      profile.reviewer = true
      await this.db.put('profile', profile)
    }
    const now = new Date().toISOString()
    state.sessions = [
      ...state.sessions.slice(-(SESSIONS - 1)),
      { id: crypto.randomUUID(), hash, label: body.device, lastSeen: now },
    ]
    state.revision++
    await this.db.put('state', state)
    await this.notePhone(profile, body.verifiedPhone)
    if (body.reviewer) {
      await this.publishing
      await remember(this.env, profile, state, true)
    }
    else this.noteActive(profile, state, true)
    return json({ secret, account: publicAccount(profile) })
  }

  private async snapshot(profile: Profile, state: State, current: string): Promise<Snapshot> {
    const stored = await messages(this.db, MESSAGES)
    const now = Date.now()
    // Keep the cached revision for reconciliation, but don't advertise an unconfirmed price.
    const offers = state.quotesUnavailable
      ? state.offers.filter((o) => !['active', 'negotiating'].includes(o.state))
      : state.offers
    const approvals = state.quotesUnavailable
      ? state.approvals.filter((a) => !a.offerId || a.state !== 'pending')
      : state.approvals
    return {
      protocol: PROTOCOL_VERSION,
      revision: state.revision,
      account: publicAccount(profile),
      messages: stored.map(([, { context: _, ...message }]) => message),
      requests: state.quotesUnavailable
        ? state.requests.map((r) => r.status === 'offers' ? { ...r, status: 'contacting' as const } : r)
        : state.requests,
      results: state.results,
      offers: offers.map((o) =>
        o.state === 'active' && o.validUntil && Date.parse(o.validUntil) < now
          ? { ...o, state: 'expired' as const }
          : o,
      ),
      approvals: approvals.map((a) =>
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
  ...(p.reviewer ? { externalActions: false } : {}),
  ...(p.emailMasked ? { emailMasked: p.emailMasked } : {}),
  ...(p.phoneMasked ? { phoneMasked: p.phoneMasked } : {}),
  ...(p.name ? { name: p.name } : {}),
  ...(p.city ? { city: p.city } : {}),
})
