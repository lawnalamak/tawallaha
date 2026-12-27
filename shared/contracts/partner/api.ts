import { z } from 'zod'
import type { InviteTarget } from './invite'
import { assistantSettings, decision, suggestion } from './assistant'
import type { EmailChallenge, EmailResult, EmailSignup } from './auth'
import { attachment, id, isoTime, text } from './common'
import { accountType, business, businessPatch } from './business'
import { branch, employee, notification, notificationPrefs, role, service, ticket, timeOff } from './org'
import type { Dashboard, ListQuery, ListResult, PartnerRequest, RequestCommand } from './request'

export const session = z.strictObject({
  businessId: id,
  employeeId: id,
  role,
  expiresAt: isoTime,
})
export type Session = z.infer<typeof session>

export const workspace = z.strictObject({
  business,
  branches: z.array(branch),
  employees: z.array(employee),
  services: z.array(service),
  timeOff: z.array(timeOff),
  assistant: assistantSettings,
  suggestions: z.array(suggestion),
  decisions: z.array(decision),
  notifications: z.array(notification),
  notificationPrefs,
  tickets: z.array(ticket),
  dataDeletionRequestedAt: isoTime.nullable(),
  /** The signed-in person's own verified sign-in email, if any. */
  loginEmail: z.string().max(120).nullable(),
  /** Present when requests can reach this partner without a WhatsApp number (switchboard.ts). */
  directRequests: z.boolean().optional(),
})
export type Workspace = z.infer<typeof workspace>

export const workspaceAction = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('update_business'), patch: businessPatch }),
  z.strictObject({
    type: z.literal('set_receiving'),
    receiving: z.boolean(),
    reason: z.string().max(200),
  }),
  z.strictObject({ type: z.literal('accept_opportunities') }),
  z.strictObject({
    type: z.literal('submit_verification'),
    documents: z.array(attachment).min(1).max(10),
  }),
  z.strictObject({ type: z.literal('save_branch'), branch }),
  z.strictObject({ type: z.literal('remove_branch'), id }),
  z.strictObject({ type: z.literal('save_employee'), employee }),
  z.strictObject({ type: z.literal('remove_employee'), id }),
  z.strictObject({ type: z.literal('save_service'), service }),
  z.strictObject({ type: z.literal('import_services'), services: z.array(service).min(1).max(300) }),
  z.strictObject({ type: z.literal('remove_service'), id }),
  z.strictObject({ type: z.literal('save_time_off'), timeOff }),
  z.strictObject({ type: z.literal('remove_time_off'), id }),
  z.strictObject({ type: z.literal('save_assistant'), settings: assistantSettings }),
  z.strictObject({ type: z.literal('request_suggestion'), requestId: id }),
  z.strictObject({
    type: z.literal('decide_suggestion'),
    id,
    approve: z.boolean(),
    editedReply: z.string().trim().max(600),
  }),
  z.strictObject({ type: z.literal('read_notifications'), ids: z.array(id) }),
  z.strictObject({ type: z.literal('save_notification_prefs'), prefs: notificationPrefs }),
  z.strictObject({
    type: z.literal('open_ticket'),
    subject: text(100, 3),
    body: text(1000, 5),
    requestId: id.nullable(),
  }),
  z.strictObject({ type: z.literal('request_data_deletion') }),
])
export type WorkspaceAction = z.infer<typeof workspaceAction>

export const signup = z.strictObject({
  type: accountType,
  name: text(32, 2),
  city: text(32, 2),
  service: text(32, 2),
  email: z.email().max(120),
  phone: text(20, 8),
})
export type Signup = z.infer<typeof signup>

export type ErrorCode =
  | 'network'
  | 'unavailable'
  | 'rate_limited'
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'expired'
  | 'invalid'
export class PartnerError extends Error {
  constructor(
    public code: ErrorCode,
    message: string = code,
  ) {
    super(message)
  }
}

/** Names the account and role a screen was drawn for. The server refuses a mismatch with 409. */
export const IDENTITY_HEADER = 'X-Partner-Identity'
export const identityKey = (session: Session | null) =>
  session && `${session.businessId}:${session.employeeId}:${session.role}`

/** Every write carries an idempotency key; repeating it must not repeat the effect. */

export interface PartnerGateway {
  readonly mode: 'simulation' | 'live'
  session(): Promise<Session | null>
  signOut(): Promise<void>
  /** Email sign-in. None of these creates a session unless a partner is already linked. */
  emailStart(email: string): Promise<EmailChallenge>
  emailResend(challengeId: string): Promise<EmailChallenge>
  emailVerify(challengeId: string, code: string): Promise<EmailResult>
  emailRegister(data: EmailSignup, key: string): Promise<Session>
  /** Signed in only: link a sign-in email to oneself after proving it. */
  linkEmailStart(email: string): Promise<EmailChallenge>
  linkEmailVerify(challengeId: string, code: string): Promise<void>
  /** The request behind an invitation link, only for the partner it was sent to. */
  openInvite(code: string): Promise<InviteTarget>
  workspace(): Promise<Workspace>
  act(action: WorkspaceAction, key: string): Promise<Workspace>
  dashboard(): Promise<Dashboard>
  list(query: ListQuery): Promise<ListResult>
  get(requestId: string): Promise<PartnerRequest>
  /** `seen` is the mark of the offer on screen (offer-seen.ts); a write over a newer one is refused. */
  command(
    requestId: string,
    command: RequestCommand,
    key: string,
    seen?: string,
  ): Promise<PartnerRequest>
  /** Called after any change that may affect what is on screen. Returns an unsubscribe. */
  subscribe(listener: () => void): () => void
  /** The same gateway, naming this identity to the server. Absent when there is no server. */
  boundTo?(identity: string): PartnerGateway
}

export const ROUTES = {
  session: ['GET', '/partner/v1/session'],
  signOut: ['POST', '/partner/v1/session/end'],
  workspace: ['GET', '/partner/v1/workspace'],
  act: ['POST', '/partner/v1/workspace/actions'],
  dashboard: ['GET', '/partner/v1/dashboard'],
  list: ['GET', '/partner/v1/requests'],
  get: ['GET', '/partner/v1/requests/:id'],
  command: ['POST', '/partner/v1/requests/:id/commands'],
  emailStart: ['POST', '/partner/v1/auth/email/start'],
  emailResend: ['POST', '/partner/v1/auth/email/resend'],
  emailVerify: ['POST', '/partner/v1/auth/email/verify'],
  emailRegister: ['POST', '/partner/v1/auth/email/register'],
  linkEmailStart: ['POST', '/partner/v1/auth/email/link'],
  linkEmailVerify: ['POST', '/partner/v1/auth/email/link/verify'],
  openInvite: ['POST', '/partner/v1/invites/open'],
} as const
export type { ListQuery }
