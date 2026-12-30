import type {
  Command,
  EmailStart,
  EmailVerify,
  LinkStart,
  LinkStatus,
  Snapshot,
} from '../../../../shared/contracts/personal'

export class GatewayError extends Error {
  constructor(
    message: string,
    /**
     * network: يعاد تلقائيًا. rejected: رفضه الخادم ولا يعاد.
     * identity: الجلسة صارت لحساب آخر، فيبقى الأمر لصاحبه.
     */
    readonly kind: 'network' | 'rejected' | 'auth' | 'identity',
  ) {
    super(message)
  }
}

/** الواجهة الوحيدة بين الشاشات والخادم. */
export interface Gateway {
  readonly mode: 'demo' | 'server'
  load(): Promise<Snapshot>
  /**
   * آمن للتكرار: نفس command.id لا ينفذ مرتين.
   * owner: الحساب الذي كُتب له الأمر، أو null للضيف. يُرفض إن اختلفت الجلسة.
   */
  send(command: Command, owner?: string | null): Promise<Snapshot>
  startEmail(email: string, lang: string): Promise<EmailStart>
  verifyEmail(challengeId: string, code: string): Promise<EmailVerify>
  startLink(phone: string, owner?: string): Promise<LinkStart>
  linkStatus(linkId: string): Promise<LinkStatus>
  /** 'pending': تم الخروج على الجهاز دون اتصال، وتُنهى الجلسة على الخادم قبل أي طلب تالٍ. */
  unlink(owner: string | null): Promise<void | 'pending'>
  deleteAccount(owner: string | null): Promise<void>
}
