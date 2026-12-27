import { z } from 'zod'

export const INTENTS = [
  'greeting',
  'request',
  'search',
  'compare',
  'book',
  'negotiate',
  'follow_up',
  'modify',
  'cancel',
  'question',
  'reminder',
  'approve',
  'other',
] as const

export const ACTION_TYPES = [
  'search',
  'contact_provider',
  'book',
  'commit_payment',
  'share_personal_data',
  'schedule_reminder',
  'escalate_human',
] as const
export type ActionType = (typeof ACTION_TYPES)[number]

/** Ordered by strength of proof; a reply may never state more than the evidence shows. */
export const EVIDENCE_KINDS = [
  'search_result',
  'contacted',
  'provider_reply',
  'confirmed_offer',
  'proposed_time',
  'confirmed_booking',
  'completed',
  // Not a strength level: the application cancelled the request named by `taskId`.
  'cancelled',
] as const
export type EvidenceKind = (typeof EVIDENCE_KINDS)[number]

export const evidenceSchema = z.object({
  id: z.string(),
  kind: z.enum(EVIDENCE_KINDS),
  summary: z.string(),
  taskId: z.string().optional(),
})
export type Evidence = z.infer<typeof evidenceSchema>

export const taskSchema = z.object({
  id: z.string(),
  userId: z.string(),
  goal: z.string(),
  status: z.enum(['open', 'waiting', 'done', 'cancelled']),
  constraints: z.record(z.string(), z.string()),
  lastAction: z.string().optional(),
  updatedAt: z.string(),
})
export type Task = z.infer<typeof taskSchema>

export const inputSchema = z.object({
  userId: z.string().min(1),
  message: z.string(),
  now: z.string(),
  history: z.array(z.object({ role: z.enum(['user', 'assistant']), text: z.string() })).default([]),
  summary: z.string().optional(),
  tasks: z.array(taskSchema).default([]),
  location: z.string().optional(),
  /** Text already extracted from audio, image or file by the host. Untrusted. */
  media: z
    .array(z.object({ type: z.enum(['audio', 'image', 'file']), content: z.string() }))
    .default([]),
  evidence: z.array(evidenceSchema).default([]),
  permissions: z.array(z.enum(ACTION_TYPES)).default([]),
  capabilities: z.array(z.enum(ACTION_TYPES)).default([]),
  preferences: z.record(z.string(), z.string()).default({}),
})
export type EngineInput = z.input<typeof inputSchema>
export type ParsedInput = z.infer<typeof inputSchema>

export const taskOpSchema = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('create'),
    ref: z.string(),
    goal: z.string(),
    constraints: z.record(z.string(), z.string()),
  }),
  z.object({
    op: z.literal('update'),
    taskId: z.string(),
    constraints: z.record(z.string(), z.string()),
  }),
  z.object({ op: z.literal('cancel'), taskId: z.string() }),
])
export type TaskOp = z.infer<typeof taskOpSchema>

export const modelOutputSchema = z.object({
  language: z.string().describe('BCP-47 code of the reply language'),
  dialect: z.string().nullable(),
  intent: z.enum(INTENTS),
  goal: z.string(),
  extracted: z
    .record(z.string(), z.string())
    .describe('keys: budget, currency, location, time, quantity, ...'),
  missing: z.array(z.string()),
  confidence: z.number().min(0).max(1),
  taskOps: z.array(taskOpSchema),
  nextStep: z.string(),
  reply: z.string().min(1),
  actions: z.array(
    z.object({ type: z.enum(ACTION_TYPES), taskRef: z.string(), details: z.string() }),
  ),
  claims: z.array(z.object({ kind: z.enum(EVIDENCE_KINDS), evidenceId: z.string() })),
})
export type ModelOutput = z.infer<typeof modelOutputSchema>

export interface ProposedAction {
  type: ActionType
  taskRef: string
  details: string
  requiresApproval: boolean
}

export type Missing =
  'city' | 'from' | 'to' | 'pickup' | 'dropoff' | 'place' | 'day' | 'hour' | 'amount' | 'count'

export interface EngineOutput extends Omit<ModelOutput, 'actions' | 'taskOps'> {
  tasks: Task[]
  actions: ProposedAction[]
  violations: string[]
  degraded: boolean
  promptVersion: string
  route?: unknown
  /** What was left out of new requests because the customer did not write it. */
  gaps?: { goal?: string; kinds: Missing[] }[]
}

export interface ModelRequest {
  system: string
  user: string
  schema: Record<string, unknown>
  signal: AbortSignal
}

/** The only thing a model vendor has to implement. */
export interface ModelProvider {
  complete(request: ModelRequest): Promise<unknown>
}
