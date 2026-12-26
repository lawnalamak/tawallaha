import express, { type ErrorRequestHandler } from 'express'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { z } from 'zod'
import { actionSchema, actorSchema, createSchema, intakeSchema, providers } from './contracts.js'
import { parseIntake } from './intake.js'
import { ApiError, openStore } from './store.js'
import { apply, createJob, visibleJob } from './workflow.js'

export function createApp(path = ':memory:', clock = () => new Date()) {
  const app = express()
  const store = openStore(path)
  app.disable('x-powered-by')
  app.use((req, res, next) => {
    const host = req.get('host')
    if (!host || !/^(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(host)) {
      throw new ApiError(403, 'هذه نسخة محلية فقط')
    }
    res.set('X-Content-Type-Options', 'nosniff')
    res.set('X-Frame-Options', 'DENY')
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const origin = req.get('origin')
      const site = req.get('sec-fetch-site')
      if ((origin && origin !== 'http://' + host) || (site && site !== 'same-origin')) {
        throw new ApiError(403, 'يجب تنفيذ العملية من داخل التطبيق')
      }
      if (!req.is('application/json')) throw new ApiError(415, 'صيغة الطلب غير مدعومة')
    }
    next()
  })
  app.use(
    '/api',
    (_req, res, next) => {
      res.set('Cache-Control', 'no-store')
      next()
    },
    express.json({ limit: '24kb' }),
  )

  const message = z.strictObject({
    id: z.uuid(),
    text: z.string().trim().min(1).max(2000),
    revision: z.number().int().nonnegative(),
  })
  app.get('/api/demo/:sender', (req, res) => {
    res.json(store.inbox.view(z.uuid().parse(req.params.sender)))
  })
  app.post('/api/demo/:sender', (req, res) => {
    const { id, text, revision } = message.parse(req.body)
    res.json(store.inbox.send(z.uuid().parse(req.params.sender), id, text, revision, clock()))
  })

  app.get('/api/state', (req, res) => {
    const actor = actorSchema.parse(req.query.actor)
    const now = clock()
    const jobs = store
      .all()
      .map((job) => visibleJob(job, actor, now))
      .filter(Boolean)
    res.json({ providers, jobs })
  })

  app.post('/api/intake', (req, res) => {
    const { text, draft } = intakeSchema.parse(req.body)
    res.json(parseIntake(text, draft, clock()))
  })

  app.post('/api/jobs', (req, res) => {
    const cmd = createSchema.parse(req.body)
    res.json(store.create(cmd, () => createJob(cmd.draft, clock(), cmd.recipients)))
  })

  app.post('/api/jobs/:id/actions', (req, res) => {
    const id = z.uuid().parse(req.params.id)
    const cmd = actionSchema.parse(req.body)
    res.json(store.change(id, cmd, (job) => apply(job, cmd, clock())))
  })

  app.use('/api', () => {
    throw new ApiError(404, 'المسار غير موجود')
  })
  app.use(express.static(resolve('site')))
  const dist = resolve('dist')
  if (existsSync(resolve(dist, 'index.html'))) {
    app.use(express.static(dist))
    app.get('/{*path}', (_req, res) => res.sendFile(resolve(dist, 'index.html')))
  }

  const errors: ErrorRequestHandler = (error, _req, res, _next) => {
    if (error instanceof ApiError) res.status(error.status).json({ error: error.message })
    else if (error instanceof z.ZodError) {
      const field = error.issues[0]?.path.at(-1)
      const message =
        field === 'price' || field === 'budget'
          ? 'تحقق من المبلغ واكتب منزلتين عشريتين كحد أقصى'
          : 'تحقق من الحقول المطلوبة وحاول مجددًا'
      res.status(400).json({ error: message })
    } else if (error.status >= 400 && error.status < 500) {
      res.status(error.status).json({ error: 'تعذّرت قراءة الطلب' })
    } else {
      console.error('Request failed', error.code ?? error.name)
      res.status(500).json({ error: 'تعذّر حفظ العملية. أعد المحاولة' })
    }
  }
  app.use(errors)
  return { app, close: store.close }
}
