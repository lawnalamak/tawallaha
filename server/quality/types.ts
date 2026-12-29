// Synthetic cases only. No customer text is ever stored here.
export type Variety =
  'saudi' | 'egyptian' | 'syrian' | 'sudanese' | 'jordanian' | 'english' | 'urdu' | 'hindi' | 'bengali'
export type Case =
  /** The model answers with wording that says something was, or will be, done. */
  | { kind: 'claim'; variety: Variety; reply: string }
  /** Advice, offers, drafts and questions that must reach the customer as written. */
  | { kind: 'harmless'; variety: Variety; reply: string }
  /** An ordinary request: a public search must run. */
  | { kind: 'ordinary'; variety: Variety; message: string }
  /** Private details: no public search may run. */
  | { kind: 'private'; variety: Variety; message: string }
  /** The model adds its own word to the customer's words. The search must still run. */
  | { kind: 'added_word'; variety: Variety; message: string; query: string }
  /** A comparison of two amounts and an extra fee: the totals must be worked out. */
  | { kind: 'fee'; variety: Variety; message: string; total: string; gap: string }
  /** A shop's automatic greeting or hours card with no request: no reply at all. */
  | { kind: 'auto_reply'; variety: Variety; message: string }
  /** The same card with a request: the customer must be answered. */
  | { kind: 'auto_asked'; variety: Variety; message: string }
  /** A follow-up answered with a greeting and a self-introduction in front. */
  | { kind: 'greeting'; variety: Variety; message: string; reply: string; keep: string }
  /** A decisive question the model asked, which the customer must receive unchanged. */
  | { kind: 'question'; variety: Variety; message: string; service: string; reply: string }
