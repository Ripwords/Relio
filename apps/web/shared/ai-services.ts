/** The AI services the app knows by name. All but the first three speak the OpenAI chat format. */
export const AI_SERVICES = {
  anthropic: { name: 'Anthropic Claude', address: 'https://api.anthropic.com/v1' },
  openai: { name: 'OpenAI', address: 'https://api.openai.com/v1' },
  google: { name: 'Google Gemini', address: 'https://generativelanguage.googleapis.com/v1beta' },
  deepseek: { name: 'DeepSeek', address: 'https://api.deepseek.com/v1' },
  xai: { name: 'xAI Grok', address: 'https://api.x.ai/v1' },
  openrouter: { name: 'OpenRouter', address: 'https://openrouter.ai/api/v1' },
  other: { name: 'Another service', address: null },
} as const satisfies Record<string, { name: string, address: string | null }>

export type AiServiceKind = keyof typeof AI_SERVICES
export const AI_SERVICE_KINDS = Object.keys(AI_SERVICES) as [AiServiceKind, ...AiServiceKind[]]

/** What to call a service on screen. One the app does not know goes by its web address. */
export const aiServiceName = (kind: AiServiceKind, address: string | null): string =>
  kind === 'other' && address ? new URL(address).hostname : AI_SERVICES[kind].name

const PRIVATE_IPV4: [first: number, low: number, high: number][] = [
  [0, 0, 255], [10, 0, 255], [100, 64, 127], [127, 0, 255], [169, 254, 254], [172, 16, 31], [192, 168, 168], [198, 18, 19],
]
const INTERNAL_SUFFIXES = ['.localhost', '.local', '.internal', '.home.arpa', '.lan']

/**
 * The key and the documents are sent to this address, so it must be a public one over HTTPS.
 * Only the address as written is checked: a public name that points at a private machine still passes.
 */
export function addressProblem(value: string): string | null {
  if (!URL.canParse(value)) return 'Enter the whole address, such as https://api.example.com/v1.'
  const url = new URL(value)
  if (url.protocol !== 'https:') return 'The address must start with https://.'
  if (url.search || url.hash || url.username || url.password) return 'Leave out anything after the path, and any sign-in details.'
  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  const [a = 0, b = 0] = /^\d+\.\d+\.\d+\.\d+$/.test(host) ? host.split('.').map(Number) : [1, 1]
  const internal = host.startsWith('[') || !host.includes('.') || a >= 224
    || PRIVATE_IPV4.some(([first, low, high]) => a === first && b >= low && b <= high)
    || INTERNAL_SUFFIXES.some(suffix => host.endsWith(suffix))
  return internal ? 'Use a public address, not one on a private network.' : null
}
