import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { applyTaskOps } from '../context/tasks.js'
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
import { checkReply, gateActions } from '../quality/guard.js'

export interface EngineOptions {
  provider: ModelProvider
  timeoutMs?: number
  newId?: () => string
}

const schema = z.toJSONSchema(modelOutputSchema) as Record<string, unknown>

/** One model call per message; at most one retry when the output is invalid or unsafe. */
export function createEngine({ provider, timeoutMs = 15_000, newId = randomUUID }: EngineOptions) {
  return async function handle(raw: EngineInput): Promise<EngineOutput> {
    const input = inputSchema.parse(raw)
    const prompt = buildPrompt(input)
    let problems: string[] = []

    for (let attempt = 0; attempt < 2; attempt++) {
      const feedback = problems.length
        ? `\nYour previous answer was rejected: ${problems.join(', ')}. Fix it.`
        : ''
      let parsed: ModelOutput
      try {
        const result = await provider.complete({
          system: prompt.system,
          user: prompt.user + feedback,
          schema,
          signal: AbortSignal.timeout(timeoutMs),
        })
        parsed = modelOutputSchema.parse(result)
      } catch (error) {
        problems = [error instanceof z.ZodError ? 'invalid_output' : 'provider_error']
        continue
      }
      problems = checkReply(parsed, input)
      if (problems.length === 0) return finalize(parsed, input, newId)
    }
    return fallback(input, problems)
  }
}

function finalize(output: ModelOutput, input: ParsedInput, newId: () => string): EngineOutput {
  const state = applyTaskOps(input.tasks, output.taskOps, input.userId, input.now, newId)
  const gated = gateActions(output, input)
  const { taskOps: _, actions: __, ...rest } = output
  return {
    ...rest,
    tasks: state.tasks,
    actions: gated.actions.map((a) => ({ ...a, taskRef: state.refs.get(a.taskRef) ?? a.taskRef })),
    violations: [...state.violations, ...gated.violations],
    degraded: false,
    promptVersion: PROMPT_VERSION,
  }
}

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
