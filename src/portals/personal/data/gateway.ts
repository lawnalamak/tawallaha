import type { Command, LinkStart, LinkStatus, Snapshot } from '../../../../shared/contracts/personal'

export class GatewayError extends Error {
  constructor(
    message: string,
    /** network: يعاد تلقائيًا. rejected: رفضه الخادم ولا يعاد. */
    readonly kind: 'network' | 'rejected' | 'auth',
  ) {
    super(message)
  }
}

/** الواجهة الوحيدة بين الشاشات والخادم. */
export interface Gateway {
  readonly mode: 'demo' | 'server'
  load(): Promise<Snapshot>
  /** آمن للتكرار: نفس command.id لا ينفذ مرتين. */
  send(command: Command): Promise<Snapshot>
  startLink(phone: string): Promise<LinkStart>
  linkStatus(linkId: string): Promise<LinkStatus>
  unlink(): Promise<void>
  deleteAccount(): Promise<void>
}
