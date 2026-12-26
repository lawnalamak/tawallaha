// Server-side only. Do not expose a public evaluation endpoint or copy the Worker secrets.
import { createEngine, type HostExtension } from '../intelligence/core/engine.js'
import { openaiProvider } from '../intelligence/core/openai.js'
import type { Environment } from './worker.js'

type Options = {
  host?: HostExtension
  attempts?: number
  timeoutMs?: number
  temperature?: number
  request?: typeof fetch
}

export function whatsappIntelligence(
  env: Pick<Environment, 'OPENAI_API_KEY' | 'OPENAI_MODEL'>,
  { temperature, request, ...options }: Options = {},
) {
  const apiKey = env.OPENAI_API_KEY?.trim()
  const model = env.OPENAI_MODEL?.trim()
  if (!apiKey || !model) throw new Error('assistant_not_configured')
  const provider = openaiProvider({
    apiKey,
    model,
    ...(temperature === undefined ? {} : { temperature }),
    ...(request ? { request } : {}),
  })
  return createEngine({ provider, ...options })
}
