/** Never pass the shared OpenAI secret to a different vendor. */
type Settings = {
  OPENAI_API_KEY?: string
  OPENAI_MODEL?: string
  INTELLIGENCE_EVAL_VENDOR?: string
  INTELLIGENCE_EVAL_KEY?: string
  INTELLIGENCE_EVAL_MODEL?: string
}

export function evaluationConfig(env: Settings) {
  const vendor = env.INTELLIGENCE_EVAL_VENDOR?.trim() || 'openai'
  if (vendor !== 'openai' && vendor !== 'anthropic') throw new Error('Invalid evaluation vendor')
  const apiKey =
    env.INTELLIGENCE_EVAL_KEY?.trim() ||
    (vendor === 'openai' ? env.OPENAI_API_KEY?.trim() : undefined)
  const model =
    env.INTELLIGENCE_EVAL_MODEL?.trim() ||
    (vendor === 'openai' ? env.OPENAI_MODEL?.trim() : undefined)
  return { vendor, apiKey, model }
}
