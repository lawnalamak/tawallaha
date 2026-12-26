import type { ModelProvider } from '../contracts/index.js'

/** Adapter over the Messages API. The host supplies the key and model; nothing is read from disk. */
export function anthropicProvider(options: {
  apiKey: string
  model: string
  maxTokens?: number
}): ModelProvider {
  return {
    async complete({ system, user, schema, signal }) {
      const response = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        signal,
        headers: {
          'content-type': 'application/json',
          'x-api-key': options.apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: options.model,
          max_tokens: options.maxTokens ?? 1500,
          system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
          messages: [{ role: 'user', content: user }],
          tools: [{ name: 'respond', description: 'Return the decision.', input_schema: schema }],
          tool_choice: { type: 'tool', name: 'respond' },
        }),
      })
      if (!response.ok) throw new Error(`model request failed: ${response.status}`)
      const body = (await response.json()) as { content?: Array<{ type: string; input?: unknown }> }
      return body.content?.find((block) => block.type === 'tool_use')?.input
    },
  }
}
