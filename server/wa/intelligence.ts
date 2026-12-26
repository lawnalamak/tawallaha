// Server-side only. Do not expose a public evaluation endpoint or copy the Worker secrets.
import { createEngine } from '../intelligence/core/engine.js'
import { openaiProvider } from '../intelligence/core/openai.js'
import type { Environment } from './worker.js'

export function whatsappIntelligence(env: Pick<Environment, 'OPENAI_API_KEY' | 'OPENAI_MODEL'>) {
  const apiKey = env.OPENAI_API_KEY?.trim()
  const model = env.OPENAI_MODEL?.trim()
  if (!apiKey || !model) throw new Error('assistant_not_configured')
  return createEngine({ provider: openaiProvider({ apiKey, model }) })
}
