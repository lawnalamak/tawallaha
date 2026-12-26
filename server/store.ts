import { inbox } from './inbox.js'
import { createHash } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Job } from '../shared/model.js'

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
  }
}

// The API never returns the internal event audience.
export type RecordJob = Omit<Job, 'events'> & {
  events: (Job['events'][number] & { audience: string })[]
}

type Command = { actor: string; key: string }

export function openStore(path: string) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path)
  db.exec(`
    PRAGMA busy_timeout = 3000;
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY,
      document TEXT NOT NULL CHECK(json_valid(document) AND json_extract(document, '$.id') = id)
    );
    CREATE TABLE IF NOT EXISTS receipts (
      actor TEXT NOT NULL,
      token TEXT NOT NULL,
      digest TEXT NOT NULL,
      job_id TEXT NOT NULL REFERENCES jobs(id),
      PRIMARY KEY (actor, token)
    );
  `)

  const receipt = db.prepare('SELECT digest, job_id FROM receipts WHERE actor = ? AND token = ?')
  const record = db.prepare('INSERT INTO receipts (actor, token, digest, job_id) VALUES (?, ?, ?, ?)')
  const insert = db.prepare('INSERT INTO jobs (id, document) VALUES (?, ?)')
  const update = db.prepare('UPDATE jobs SET document = ? WHERE id = ?')
  const get = db.prepare('SELECT document FROM jobs WHERE id = ?')
  const list = db.prepare('SELECT document FROM jobs ORDER BY rowid DESC')

  function read(id: string): RecordJob {
    const row = get.get(id)
    if (!row) throw new ApiError(404, 'الطلب غير موجود')
    return JSON.parse(String(row.document))
  }

  // Acquire the writer lock before reading either the receipt or the job.
  // A failed transition never consumes the retry key or modifies the aggregate.
  function write(id: string | null, command: Command, mutate: () => RecordJob) {
    const { actor, key } = command
    const digest = createHash('sha256')
      .update(JSON.stringify([id, command]))
      .digest('hex')
    db.exec('BEGIN IMMEDIATE')
    try {
      const previous = receipt.get(actor, key)
      if (previous && previous.digest !== digest) {
        throw new ApiError(409, 'استُخدم رمز المحاولة لعملية مختلفة. حدّث الطلب ثم حاول مجددًا')
      }
      let jobId: string
      if (previous) {
        jobId = String(previous.job_id)
      } else {
        const job = mutate()
        jobId = job.id
        if (id === null) insert.run(jobId, JSON.stringify(job))
        else update.run(JSON.stringify(job), id)
        record.run(actor, key, digest, jobId)
      }
      db.exec('COMMIT')
      return { id: jobId }
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  return {
    inbox: inbox(db),
    all: (): RecordJob[] => list.all().map((row) => JSON.parse(String(row.document))),
    create: (command: Command, make: () => RecordJob) => write(null, command, make),
    change: (id: string, command: Command, apply: (job: RecordJob) => void) =>
      write(id, command, () => {
        const job = read(id)
        apply(job)
        return job
      }),
    close: () => db.close(),
  }
}
