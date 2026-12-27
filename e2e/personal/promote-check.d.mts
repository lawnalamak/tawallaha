export function promotionProblems(options: {
  base?: string
  fingerprint?: string
  also?: string[]
  fetch?: (url: string, init?: RequestInit) => Promise<Response>
}): Promise<string[]>
