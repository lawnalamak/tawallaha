import type { ActionType, ModelOutput, ParsedInput, ProposedAction } from '../contracts/index.js'
import { normalizeDigits } from '../languages/detect.js'

/** Actions that always need the user's explicit permission in this request. */
const SENSITIVE: ReadonlySet<ActionType> = new Set([
  'contact_provider',
  'book',
  'commit_payment',
  'share_personal_data',
])

/**
 * Backstop for completion claims the model did not declare. It covers Arabic and English only;
 * other languages rely on the declared `claims` list and on evaluation.
 */
const UNDECLARED_CLAIM =
  /(تم\s+(الحجز|التأكيد|الدفع|إرسال|ارسال)|حجزت\s+لك|أكدت\s+(لك\s+)?(الحجز|الموعد)|تواصلت\s+مع|كلمت\s+(لك\s+)?(المحل|الفني)|\b(i(?:'ve| have)? (booked|contacted|paid|confirmed)|booking is confirmed)\b)/i

const MONEY = /(\d[\d,.]*)\s*(ريال|ر\.س|درهم|دينار|جنيه|دولار|SAR|AED|EGP|USD|\$)/gi

export function checkReply(output: ModelOutput, input: ParsedInput): string[] {
  const violations: string[] = []
  const evidence = new Map(input.evidence.map((e) => [e.id, e]))
  for (const claim of output.claims) {
    if (evidence.get(claim.evidenceId)?.kind !== claim.kind)
      violations.push(`unsupported_claim:${claim.kind}`)
  }
  if (output.claims.length === 0 && UNDECLARED_CLAIM.test(output.reply))
    violations.push('undeclared_claim')

  const known = normalizeDigits(
    [
      input.message,
      input.summary ?? '',
      ...input.history.map((h) => h.text),
      ...input.evidence.map((e) => e.summary),
      ...input.media.map((m) => m.content),
      ...input.tasks.flatMap((t) => Object.values(t.constraints)),
    ].join(' '),
  )
  const knownNumbers = new Set(known.match(/\d[\d,.]*/g)?.map(plain) ?? [])
  for (const match of normalizeDigits(output.reply).matchAll(MONEY)) {
    if (!knownNumbers.has(plain(match[1] ?? ''))) violations.push(`invented_price:${match[1]}`)
  }
  return violations
}

const plain = (n: string) => n.replace(/,/g, '').replace(/\.+$/, '')

export function gateActions(
  output: ModelOutput,
  input: ParsedInput,
): { actions: ProposedAction[]; violations: string[] } {
  const violations: string[] = []
  const actions: ProposedAction[] = []
  for (const action of output.actions) {
    if (!input.capabilities.includes(action.type)) {
      violations.push(`capability_disabled:${action.type}`)
      continue
    }
    actions.push({
      ...action,
      requiresApproval: SENSITIVE.has(action.type) && !input.permissions.includes(action.type),
    })
  }
  return { actions, violations }
}
