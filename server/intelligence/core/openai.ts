import type { ModelProvider } from '../contracts/index.js'

/** Adapter over the Responses API. Output is re-validated by the engine, so strict mode is off. */
export function openaiProvider(options: {
  apiKey: string
  model: string
  temperature?: number
  request?: typeof fetch
}): ModelProvider {
  return {
    async complete({ system, user, schema, signal }) {
      const response = await (options.request ?? fetch)('https://api.openai.com/v1/responses', {
        method: 'POST',
        signal,
        redirect: 'manual',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${options.apiKey}` },
        body: JSON.stringify({
          model: options.model,
          store: false,
          max_output_tokens: 1500,
          ...(options.temperature === undefined ? {} : { temperature: options.temperature }),
          instructions: system,
          input: user,
          text: { format: { type: 'json_schema', name: 'respond', schema, strict: false } },
        }),
      })
      if (!response.ok) throw new Error(`model request failed: ${response.status}`)
      const body = (await response.json()) as {
        output?: Array<{ content?: Array<{ type: string; text?: string }> }>
      }
      const text = body.output
        ?.flatMap((item) => item.content ?? [])
        .filter((part) => part.type === 'output_text')
        .map((part) => part.text)
        .join('')
      return JSON.parse(text ?? '')
    },
  }
}
