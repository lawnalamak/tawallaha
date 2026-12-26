import { DatabaseSync } from 'node:sqlite'
import { ApiError } from './store.js'
import { emptyThread, respond, type Thread } from './conversation.js'

// Synthetic sender IDs only. Any future real channel must derive identity from a verified sender.
export function inbox(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS threads (
      sender TEXT PRIMARY KEY, revision INTEGER NOT NULL, document TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS handled (
      sender TEXT NOT NULL, message_id TEXT NOT NULL, PRIMARY KEY(sender,message_id)
    );
  `)
  const read = db.prepare('SELECT revision,document FROM threads WHERE sender=?')
  const save = db.prepare('INSERT OR REPLACE INTO threads VALUES(?,?,?)')
  const accept = db.prepare('INSERT OR IGNORE INTO handled VALUES(?,?)')
  function get(sender: string) {
    const row = read.get(sender)
    const thread: Thread = row ? JSON.parse(String(row.document)) : emptyThread()
    return { thread, revision: Number(row?.revision ?? 0) }
  }
  function view(sender: string) {
    const { thread, revision } = get(sender)
    return { revision, lastId: thread.lastId, messages: thread.messages }
  }
  function send(sender: string, id: string, text: string, revision: number, now: Date) {
    db.exec('BEGIN IMMEDIATE')
    try {
      if (accept.run(sender, id).changes) {
        const current = get(sender)
        if (current.revision !== revision)
          throw new ApiError(409, 'وصل رد جديد. راجع المحادثة قبل الإرسال.')
        const result = respond(current.thread, text, now)
        result.lastId = id
        result.messages = result.messages.slice(-60)
        save.run(sender, revision + 1, JSON.stringify(result))
      }
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    return view(sender)
  }
  return { view, send }
}
