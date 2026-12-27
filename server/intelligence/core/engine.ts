import { z } from 'zod'
import { applyTaskOps, sameOpenTask } from '../context/tasks.js'
import {
  inputSchema,
  modelOutputSchema,
  type EngineInput,
  type EngineOutput,
  type ModelOutput,
  type ModelProvider,
  type ParsedInput,
} from '../contracts/index.js'
import { dominantScript } from '../languages/detect.js'
import { buildPrompt, PROMPT_VERSION } from '../prompts/v1.js'
import {
  asksToChange,
  cancellationProof,
  claimsCancellation,
  confirmedText,
  unprovenText,
} from '../quality/cancellation.js'
import { checkReply, gateActions } from '../quality/guard.js'
import { unclearCancel, unclearUpdate, whichChangeText, whichText } from '../quality/target.js'
import { misstatedDetail } from '../quality/details.js'
import { misstatedValue } from '../quality/values.js'
import { askMissing, checkCreated, type Gap } from '../quality/created.js'

export interface EngineOptions {
  provider: ModelProvider
  timeoutMs?: number
  newId?: () => string
  attempts?: number
  /** Extra fields a host needs from the same model call, returned as `route`. */
  host?: HostExtension
}

export interface HostExtension {
  instructions: string
  schema: Record<string, unknown>
  parse(value: unknown): unknown
  /** Text the host may send instead of `reply`; checked by the same guard. */
  reply(value: unknown): string
}

const schema = z.toJSONSchema(modelOutputSchema) as Record<string, unknown>

/** One model call per message; at most one retry when the output is invalid or unsafe. */
export function createEngine({
  provider,
  timeoutMs = 15_000,
  newId = () => crypto.randomUUID(),
  attempts = 2,
  host,
}: EngineOptions) {
  const outputSchema = host
    ? {
        ...schema,
        properties: { ...(schema.properties as object), route: host.schema },
        required: [...(schema.required as string[]), 'route'],
      }
    : schema
  return async function handle(raw: EngineInput): Promise<EngineOutput> {
    const input = inputSchema.parse(raw)
    const prompt = buildPrompt(input)
    let problems: string[] = []

    for (let attempt = 0; attempt < attempts; attempt++) {
      const feedback = problems.length
        ? `\nYour previous answer was rejected: ${problems.join(', ')}. Fix it.`
        : ''
      let parsed: ModelOutput
      let route: unknown
      try {
        const result = await provider.complete({
          system: host ? `${prompt.system}\n\n${host.instructions}` : prompt.system,
          user: prompt.user + feedback,
          schema: outputSchema,
          signal: AbortSignal.timeout(timeoutMs),
        })
        parsed = modelOutputSchema.parse(result)
        if (host) route = host.parse((result as { route?: unknown }).route)
      } catch (error) {
        const invalid = error instanceof z.ZodError || (error as Error).name === 'ZodError'
        problems = [invalid ? 'invalid_output' : 'provider_error']
        continue
      }
      const reply = host ? `${parsed.reply}\n${host.reply(route)}` : parsed.reply
      problems = checkReply({ ...parsed, reply }, input)
      if (problems.length === 0)
        return { ...finalize(parsed, input, newId), ...(host ? { route } : {}) }
    }
    return fallback(input, problems)
  }
}

function finalize(output: ModelOutput, input: ParsedInput, newId: () => string): EngineOutput {
  const own = input.tasks.filter((t) => t.userId === input.userId)
  const open = own.filter((t) => t.status === 'open' || t.status === 'waiting')
  // Decided before any state changes: a cancel the words do not support is not applied.
  const chosen = output.taskOps.flatMap((op) => (op.op === 'cancel' ? [op.taskId] : []))
  const unclear = unclearCancel(input.message, open, chosen)
  // A "create" that repeats an open goal with other details is a change to that request.
  const changedBy = (op: ModelOutput['taskOps'][number]) => {
    if (op.op === 'update') return [op.taskId]
    const same = op.op === 'create' ? sameOpenTask(open, op.goal) : undefined
    const differs =
      same &&
      Object.entries(op.op === 'create' ? op.constraints : {}).some(
        ([key, value]) => same.constraints[key] !== value,
      )
    return differs ? [same.id] : []
  }
  const updates = output.taskOps.flatMap(changedBy)
  const wrongTarget = unclearUpdate(input.message, input.history, open, updates)
  const changes = output.taskOps.flatMap((op) =>
    op.op === 'cancel'
      ? []
      : changedBy(op).map((taskId) => ({ taskId, constraints: op.constraints })),
  )
  // New requests are held to the same words; one that only repeats an open goal saves nothing new.
  const creates = output.taskOps.flatMap((op) =>
    op.op === 'create' && !sameOpenTask(open, op.goal) ? [op] : [],
  )
  const created = checkCreated(input.message, input.history, open, creates, input.now)
  const recorded = creates.map((op) => op.constraints)
  const wrongValue =
    !wrongTarget &&
    (misstatedValue(input.message, input.history, open, changes, input.now, created.others) ||
      misstatedDetail(
        input.message,
        input.history,
        open,
        changes,
        recorded,
        input.now,
        created.others,
      ))
  const misaimed = wrongTarget || wrongValue
  const missing: Gap[] = []
  const gapped = new Set<string>()
  const taskOps = output.taskOps.flatMap((op) => {
    if ((unclear && op.op === 'cancel') || (misaimed && changedBy(op).length)) return []
    const at = op.op === 'create' ? creates.indexOf(op) : -1
    const checked = created.results[at]
    if (op.op !== 'create' || !checked) return [op]
    // Without its wrong words the goal may name an open request; merging would change that one
    const merges = checked.goal !== op.goal && sameOpenTask(open, checked.goal)
    // A place left out of the name needs no question of its own
    if (!checked.kinds.length && !merges) return [{ ...op, goal: checked.goal }]
    gapped.add(op.ref)
    missing.push({ goal: checked.goal, kinds: checked.kinds.length ? checked.kinds : ['place'] })
    if (merges) return []
    return [{ ...op, goal: checked.goal, constraints: checked.constraints }]
  })
  const state = applyTaskOps(input.tasks, taskOps, input.userId, input.now, newId)
  const gated = gateActions(output, input)
  const { taskOps: _, actions: __, ...rest } = output
  // The engine executes nothing: only the host's execution result can back a cancellation.
  const held = misaimed || missing.length > 0
  const claimed =
    !unclear &&
    !held &&
    claimsCancellation(output.reply, {
      message: input.message,
      history: input.history.filter((h) => h.role === 'user').map((h) => h.text),
      requests: open.map((t) => t.goal),
    })
  const proof = claimed ? cancellationProof(input.message, input.evidence, own, chosen) : null
  const arabic = dominantScript(input.message) === 'arabic'
  const correction = proof
    ? confirmedText(arabic, proof)
    : chosen.length || asksToChange(input.message)
      ? notExecuted(input)
      : unprovenText(arabic)
  return {
    ...rest,
    ...(claimed ? { reply: correction } : {}),
    ...(held
      ? {
          reply: [
            misaimed
              ? whichChangeText(
                  output.language,
                  open.map((t) => t.goal),
                  [],
                  wrongValue,
                )
              : '',
            missing.length ? askMissing(output.language, missing) : '',
          ]
            .filter(Boolean)
            .join('\n'),
        }
      : {}),
    ...(missing.length ? { gaps: missing } : {}),
    ...(unclear
      ? {
          reply: whichText(
            arabic,
            open.map((t) => t.goal),
          ),
        }
      : {}),
    tasks: state.tasks,
    actions: gated.actions
      .filter((a) => !(misaimed && updates.includes(a.taskRef)) && !gapped.has(a.taskRef))
      .map((a) => ({ ...a, taskRef: state.refs.get(a.taskRef) ?? a.taskRef })),
    violations: [
      ...state.violations,
      ...gated.violations,
      ...(claimed && !proof ? ['unbacked_cancellation'] : []),
      ...(unclear ? ['unclear_cancel_target'] : []),
      ...(misaimed ? ['unclear_update_target'] : []),
      ...(wrongValue ? ['unclear_update_value'] : []),
      ...(missing.length ? ['unclear_new_value'] : []),
    ],
    degraded: false,
    promptVersion: PROMPT_VERSION,
  }
}

const notExecuted = (input: ParsedInput) =>
  dominantScript(input.message) === 'arabic'
    ? 'ما ألغيت أي حجز أو اتفاق خارجي. أكّد الإلغاء مع الجهة نفسها.'
    : 'No booking or outside arrangement was cancelled. Please confirm it with the provider.'

/** Says honestly that nothing was done; keeps every task as it was. */
function fallback(input: ParsedInput, violations: string[]): EngineOutput {
  const arabic = dominantScript(input.message) === 'arabic'
  return {
    language: arabic ? 'ar' : 'en',
    dialect: null,
    intent: 'other',
    goal: '',
    extracted: {},
    missing: [],
    confidence: 0,
    nextStep: 'retry_or_escalate',
    reply: arabic
      ? 'وصلتني رسالتك، لكن ما قدرت أعالجها الآن وما نفذت أي شي. أرسلها مرة ثانية بعد شوي.'
      : "I got your message but couldn't process it, and nothing was done. Please send it again shortly.",
    claims: [],
    tasks: input.tasks.filter((t) => t.userId === input.userId),
    actions: [],
    violations,
    degraded: true,
    promptVersion: PROMPT_VERSION,
  }
}
