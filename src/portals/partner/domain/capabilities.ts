/**
 * What the server can actually carry out. A role may allow an action that no server route performs
 * yet, and a button for it would only fail, so the screens ask both.
 */
import type { RequestCommand, WorkspaceAction } from '../../../../shared/contracts/partner'
import type { Capability } from '../../../../shared/contracts/partner/dispatch'

export type Server = {
  /** What the server named in its task distribution snapshot; empty when it has none. */
  capabilities: readonly Capability[]
  /** The in-browser preview, which also performs what the contract cannot yet name. */
  preview: boolean
}

/** `live`: done by the server today. `unlisted`: no capability names it yet. */
type Need = Capability | 'live' | 'unlisted'

const ACTIONS: Record<WorkspaceAction['type'], Need> = {
  accept_opportunities: 'live',
  set_receiving: 'live',
  update_business: 'profile',
  submit_verification: 'profile',
  save_branch: 'branches',
  remove_branch: 'branches',
  save_employee: 'team',
  remove_employee: 'team',
  save_service: 'catalog',
  import_services: 'catalog',
  remove_service: 'catalog',
  save_time_off: 'availability',
  remove_time_off: 'availability',
  save_assistant: 'assistant',
  request_suggestion: 'assistant',
  decide_suggestion: 'assistant',
  read_notifications: 'notifications',
  save_notification_prefs: 'notifications',
  open_ticket: 'unlisted',
  request_data_deletion: 'unlisted',
}

const COMMANDS: Record<RequestCommand['type'], Need> = {
  view: 'live',
  send_offer: 'live',
  revise_offer: 'live',
  withdraw_offer: 'live',
  decline: 'live',
  ask_clarification: 'unlisted',
  decline_discount: 'execution',
  confirm_appointment: 'execution',
  decline_appointment: 'execution',
  propose_reschedule: 'execution',
  start: 'execution',
  add_note: 'execution',
  add_proof: 'execution',
  report_done: 'execution',
  reply_complaint: 'execution',
}

const met = (need: Need, server: Server) =>
  need === 'live' || server.preview || (need !== 'unlisted' && server.capabilities.includes(need))

export const canRunAction = (type: WorkspaceAction['type'], server: Server) =>
  met(ACTIONS[type], server)
export const canRunCommand = (type: RequestCommand['type'], server: Server) =>
  met(COMMANDS[type], server)
