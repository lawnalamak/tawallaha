import type { Listing } from './admin-read.js'
/**
 * حارس صغير لكل مفتاح: رموز البريد، حدود الطلبات، ربط الأرقام، وصندوق البلاغات.
 * كل نسخة منه تعالج طلباتها بالتسلسل، فلا يُستهلك رمز مرتين ولا يُتجاوز حد بطلبين متزامنين.
 */
import { json, random, same, sha256, type DoState } from './env.js'

const minute = 60_000
const hour = 60 * minute
export const CODE_TTL = 10 * minute
export const RESEND_AFTER = minute
export const ATTEMPTS = 5

type Challenge = { id: string; hash: string; expires: number; attempts: number; dead?: boolean }
type Identity = {
  challenge?: Challenge
  /** ما قبل آخر إصدار: يعود إن لم يصل بريد الجديد. */
  previous?: Challenge
  sends?: number[]
  account?: string
}
export type Report = { account: string; at: string; type: 'report' | 'rating'; detail: unknown }

export class PersonalGate {
  constructor(private state: DoState) {}

  async fetch(request: Request) {
    const op = new URL(request.url).pathname.slice(1)
    const body = (await request.json()) as any
    const db = this.state.storage
    const now = Date.now()
    switch (op) {
      case 'directory.restore': {
        const key = 'account/' + body.user.id
        if (!(await db.get(key))) await db.put(key, { id: body.id, at: body.at, user: body.user })
        return json({})
      }
      case 'directory.list':
        return json([...(await db.list<Listing>({ prefix: 'account/' })).values()])
      case 'directory.get':
        return json((await db.get<Listing>('account/' + body.key)) ?? null)
      case 'activity.note':
      case 'activity.recent':
      case 'activity.forget': {
        // Only a masked profile projection survives the recent-activity window.
        if (op === 'activity.note' && body.user && /^us_[a-zA-Z_-]{21}$/.test(body.user.id))
          await db.put('account/' + body.user.id, { id: body.id, at: now, user: body.user })
        if (op === 'activity.forget' && body.key) await db.delete('account/' + body.key)
        const active = ((await db.get<{ id: string; at: number }[]>('recent')) ?? []).filter(
          (entry) => entry.at > now - 24 * hour && entry.id !== body.id,
        )
        if (op === 'activity.recent') return json(active.slice(0, 40))
        if (op === 'activity.note') active.unshift({ id: body.id, at: now })
        await db.put('recent', active.slice(0, 40))
        await db.setAlarm(Math.min(...active.map((entry) => entry.at + 24 * hour), now + 24 * hour))
        return json({})
      }
      case 'take': {
        const recent = ((await db.get<number[]>('hits')) ?? []).filter((t) => t > now - body.window)
        if (recent.length >= body.max) return json({ ok: false })
        await db.put('hits', [...recent, now])
        await this.expire(body.window)
        return json({ ok: true })
      }
      /** يصدر رمزًا جديدًا ويلغي السابق (إلا إن تعذر إرسال الجديد). */
      case 'code.issue': {
        // Finish async hashing before reading storage so no pending await can split the read and write.
        const id = body.prefix + '.' + random(16)
        const hash = await sha256(id + ':' + body.code)
        const identity = (await db.get<Identity>('identity')) ?? {}
        const sends = (identity.sends ?? []).filter((t) => t > now - hour)
        const last = sends.at(-1)
        if ((last && now - last < RESEND_AFTER) || sends.length >= body.perHour)
          return json({ ok: false })
        const expires = now + CODE_TTL
        await db.put('identity', {
          ...identity,
          sends: [...sends, now],
          previous: identity.challenge,
          challenge: { id, hash, expires, attempts: 0 },
        } satisfies Identity)
        return json({
          ok: true,
          challengeId: id,
          expiresAt: new Date(expires).toISOString(),
          resendAt: new Date(now + RESEND_AFTER).toISOString(),
        })
      }
      /** يُلغي إصدارًا لم يصل بريده، حتى لا يُحتسب على المستخدم. */
      case 'code.revoke': {
        const identity = (await db.get<Identity>('identity')) ?? {}
        if (identity.challenge?.id !== body.challengeId) return json({})
        await db.put('identity', {
          ...identity,
          sends: identity.sends?.slice(0, -1),
          // الرمز الذي وصل صاحبه من قبل يبقى صالحًا لمدته.
          challenge: identity.previous,
          previous: undefined,
        })
        return json({})
      }
      case 'code.check': {
        const hash = await sha256(body.challengeId + ':' + body.code)
        const identity = (await db.get<Identity>('identity')) ?? {}
        const challenge = identity.challenge
        if (!challenge || challenge.id !== body.challengeId || challenge.expires <= now)
          return json({ state: 'expired' })
        if (challenge.attempts >= ATTEMPTS) return json({ state: 'locked' })
        if (challenge.dead) return json({ state: 'expired' })
        if (!same(challenge.hash, hash)) {
          challenge.attempts++
          await db.put('identity', identity)
          return json(
            challenge.attempts >= ATTEMPTS
              ? { state: 'locked' }
              : { state: 'invalid', attemptsLeft: ATTEMPTS - challenge.attempts },
          )
        }
        challenge.dead = true
        identity.account ??= crypto.randomUUID()
        await db.put('identity', identity)
        return json({ state: 'verified', account: identity.account })
      }
      /** يعطي رقم الجوال المؤكد حسابه، أو ينشئه. */
      case 'claim': {
        const identity = (await db.get<Identity>('identity')) ?? {}
        if (identity.account && identity.account !== body.account) return json({ ok: false })
        await db.put('identity', { ...identity, account: body.account })
        return json({ ok: true })
      }
      case 'link.step': {
        const record = await db.get<{ expires: number; value: import('./link').Pending }>('record')
        const value = record?.value
        if (!record || !value || record.expires <= now || value.expires <= now || value.state === 'used')
          return json({ state: 'expired' })
        if (body.device) {
          if (
            value.linkId !== body.linkId ||
            !same(value.device, body.device) ||
            value.owner !== body.owner
          )
            return json({ state: 'expired' })
          if (value.state !== 'verified') return json({ state: 'pending' })
          await db.delete('record')
          return json({ state: 'verified', phone: value.phone })
        }
        if (value.phone !== body.phone) return json({ state: 'wrong' })
        if (value.state === 'verified') return json({ state: 'verified' })
        if (!body.confirm || !value.asked || body.at < value.asked) {
          value.asked ??= body.at
          await db.put('record', record)
          return json({ state: 'ask', attach: !!value.owner })
        }
        value.state = 'verified'
        await db.put('record', record)
        return json({ state: 'verified' })
      }
      case 'account': {
        const identity = (await db.get<Identity>('identity')) ?? {}
        identity.account ??= crypto.randomUUID()
        await db.put('identity', identity)
        return json({ account: identity.account })
      }
      /** عند حذف الحساب: لا يبقى ما يربط البريد أو الرقم به. */
      case 'forget': {
        const identity = await db.get<Identity>('identity')
        if (identity?.account && identity.account === body.account) await db.deleteAll()
        return json({})
      }
      case 'record.put': {
        await db.put('record', { value: body.value, expires: now + body.ttl })
        await this.expire(body.ttl)
        return json({})
      }
      case 'record.get': {
        const record = await db.get<{ value: unknown; expires: number }>('record')
        return json({ value: record && record.expires > now ? record.value : null })
      }
      case 'record.delete': {
        await db.delete('record')
        return json({})
      }
      case 'inbox.add': {
        const list = (await db.get<Report[]>('inbox')) ?? []
        await db.put('inbox', [...list, body as Report].slice(-500))
        return json({})
      }
      case 'inbox.list':
        return json({ items: (await db.get<Report[]>('inbox')) ?? [] })
      case 'inbox.forget': {
        const list = (await db.get<Report[]>('inbox')) ?? []
        await db.put(
          'inbox',
          list.filter((r) => r.account !== body.account),
        )
        return json({})
      }
    }
    return json({ error: 'unknown' }, 404)
  }

  /** ما له عمر (حدود، سجلات مؤقتة) يُمحى بعده. هويات البريد لا منبه لها فتبقى. */
  private async expire(ttl: number) {
    await this.state.storage.setAlarm(Date.now() + ttl + minute)
  }

  async alarm() {
    const db = this.state.storage
    const list = await db.get<{ id: string; at: number }[]>('recent')
    if (list) {
      const fresh = list.filter((item) => item.at + 24 * hour > Date.now())
      if (fresh.length) {
        await db.put('recent', fresh)
        await db.setAlarm(Math.min(...fresh.map((item) => item.at)) + 24 * hour)
      } else await db.delete('recent')
      return
    }
    if (!(await db.get('identity')) && !(await db.list({ prefix: 'account/', limit: 1 })).size)
      await db.deleteAll()
  }
}
