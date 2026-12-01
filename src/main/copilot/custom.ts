import { randomUUID } from 'node:crypto'
import type { CopilotContextFile, CopilotDocument, CopilotInlineCompletion, CopilotPosition } from '../../shared/copilot'
import type { ProviderVault } from '../projects/provider'

const contextFileLimit = 3
const contextBytesPerFile = 4096
const secretPathPattern = /(?:^|\/)\.env(?:\.|$)|\.(?:pem|key|p12|pfx|keystore|crt)$|(?:^|\/)(?:secrets?|credentials?|id_rsa|id_ed25519)(?:[._/-]|$)|(?:^|\/)\.(?:npmrc|pypirc|netrc|aws|ssh|gnupg)(?:\/|$)/i
const secretLinePattern = /(?:api[_-]?key|secret|password|passwd|\btoken\b|authorization|bearer\s|private[_-]?key|AKIA[A-Z0-9]{16}|-----BEGIN)/i

/** Drop lines that look secret-bearing, then cap the bytes. Best-effort, not a guarantee. */
function redactSnippet(text: string, maxBytes: number): string {
  const kept = text.split(/\r\n|\r|\n/).filter(line => !secretLinePattern.test(line)).join('\n')
  return Buffer.byteLength(kept) > maxBytes ? kept.slice(0, maxBytes) : kept
}

/** Bound and secret-exclude renderer-supplied open-file context before it is sent to the user's provider. */
export function prepareCustomContext(context: unknown, excludeUri: string): { path: string; languageId: string; text: string }[] {
  if (!Array.isArray(context)) return []
  const out: { path: string; languageId: string; text: string }[] = []
  for (const raw of context) {
    if (out.length >= contextFileLimit) break
    const file = raw as Partial<CopilotContextFile> | null
    if (!file || typeof file.uri !== 'string' || file.uri === excludeUri || typeof file.text !== 'string') continue
    let path: string
    try { const url = new URL(file.uri); if (url.protocol !== 'file:') continue; path = decodeURIComponent(url.pathname) } catch { continue }
    if (secretPathPattern.test(path)) continue
    const text = redactSnippet(file.text, contextBytesPerFile)
    if (!text.trim()) continue
    const languageId = typeof file.languageId === 'string' && /^[A-Za-z0-9_+.-]{1,64}$/.test(file.languageId) ? file.languageId : 'text'
    out.push({ path: path.split('/').slice(-2).join('/'), languageId, text })
  }
  return out
}

/**
 * Custom inline completions from the user's own OpenAI-compatible provider,
 * reusing the same encrypted provider vault as online explanations. It mirrors
 * the hardened network discipline in projects/provider.ts: validated HTTPS
 * endpoint (enforced by the vault), no redirects, bounded response, a timeout,
 * and credential-echo guards. The decrypted key never leaves the main process.
 */
const responseLimit = 48 * 1024
const prefixLimit = 6000
const suffixLimit = 2000
const insertLimit = 2000
const apiKeyPattern = /^[A-Za-z0-9._~+\/=-]{8,4096}$/

const systemPrompt = [
  'You are an inline code completion engine inside a text editor.',
  'Continue the code at the <CURSOR> marker, between the <PREFIX> already typed and the <SUFFIX> that follows.',
  'Return ONLY the raw text to insert at the cursor: no explanations, no commentary, no Markdown code fences, no surrounding quotes.',
  'Keep it short and syntactically consistent with the surrounding code. If no useful completion is possible, return an empty string.',
].join(' ')

function splitAtCursor(text: string, at: CopilotPosition): { prefix: string; suffix: string } {
  const lines = text.split(/\r\n|\r|\n/)
  if (!Number.isSafeInteger(at.line) || at.line < 0 || at.line >= lines.length
    || !Number.isSafeInteger(at.character) || at.character < 0) throw new Error('Completion position is outside the document.')
  const line = lines[at.line] ?? ''
  const column = Math.min(at.character, line.length)
  const prefix = [...lines.slice(0, at.line), line.slice(0, column)].join('\n')
  const suffix = [line.slice(column), ...lines.slice(at.line + 1)].join('\n')
  return { prefix: prefix.slice(-prefixLimit), suffix: suffix.slice(0, suffixLimit) }
}

async function boundedText(response: Response): Promise<string> {
  if (!response.body) throw new Error('The custom completion provider returned no response.')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  const chunks: string[] = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > responseLimit) throw new Error('The custom completion response exceeds its size limit.')
      chunks.push(decoder.decode(value, { stream: true }))
    }
    return chunks.join('') + decoder.decode()
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}

/** Verifies the configured custom provider end-to-end with a minimal, cancellable request. */
export async function testCustomProvider(vault: ProviderVault, signal: AbortSignal,
  request: typeof fetch = fetch): Promise<{ ok: true; model: string }> {
  const settings = await vault.get()
  if (!settings.hasKey || !settings.model) throw new Error('Set a provider base URL, model, and API key first.')
  const options = await vault.unlock(settings)
  if (!apiKeyPattern.test(options.apiKey)) throw new Error('The saved provider key cannot be used.')
  let response: Response
  try {
    response = await request(options.endpoint + '/chat/completions', {
      method: 'POST', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
      headers: { authorization: 'Bearer ' + options.apiKey, 'content-type': 'application/json' },
      body: JSON.stringify({ model: options.model, max_completion_tokens: 1, temperature: 0, store: false,
        messages: [{ role: 'user', content: 'ping' }] }),
    })
  } catch {
    throw new Error('Could not reach the provider — check the base URL, your network, or that the request was not cancelled.')
  }
  await response.body?.cancel().catch(() => undefined)
  if (response.status === 401 || response.status === 403) throw new Error('The provider rejected the API key (HTTP ' + response.status + ').')
  if (response.status === 404) throw new Error('The provider did not recognize the endpoint or model (HTTP 404).')
  if (!response.ok) throw new Error('The provider returned HTTP ' + response.status + '. Check the model ID and your plan.')
  return { ok: true, model: options.model }
}

export async function requestCustomCompletion(vault: ProviderVault, document: CopilotDocument, at: CopilotPosition,
  signal: AbortSignal, request: typeof fetch = fetch, context?: unknown): Promise<CopilotInlineCompletion[]> {
  const settings = await vault.get()
  if (!settings.hasKey || !settings.model) throw new Error('Configure a provider base URL, model, and API key for custom completions.')
  const options = await vault.unlock(settings)
  if (!apiKeyPattern.test(options.apiKey)) throw new Error('The saved provider key cannot be used for custom completions.')
  const { prefix, suffix } = splitAtCursor(document.text, at)
  const extra = prepareCustomContext(context, document.uri)
  const contextBlock = extra.length
    ? 'Nearby open files for context only (do not repeat them):\n'
      + extra.map(file => `<FILE path="${file.path}" lang="${file.languageId}">\n${file.text}\n</FILE>`).join('\n') + '\n\n'
    : ''
  const userContent = contextBlock + `Language: ${document.languageId}\n<PREFIX>\n${prefix}\n<CURSOR>\n${suffix}\n</SUFFIX>`
  if (userContent.includes(options.apiKey)) throw new Error('Remove the configured API key from the source before requesting completions.')
  let response: Response
  try {
    response = await request(options.endpoint + '/chat/completions', {
      method: 'POST', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
      headers: { authorization: 'Bearer ' + options.apiKey, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: options.model, max_completion_tokens: 256, temperature: 0, store: false, stream: false,
        messages: [{ role: 'system', content: systemPrompt }, { role: 'user', content: userContent }],
      }),
    })
  } catch {
    throw new Error('The custom completion provider could not be reached, timed out, or was cancelled.')
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined)
    throw new Error('The custom completion provider returned HTTP ' + response.status + '.')
  }
  let content: unknown
  try {
    const body = JSON.parse(await boundedText(response)) as { choices?: { message?: { content?: unknown } }[] }
    content = body?.choices?.[0]?.message?.content
  } catch { return [] }
  if (typeof content !== 'string') return []
  let insert = content
  const fenced = insert.match(/^\s*```[^\n]*\n([\s\S]*?)\n?```\s*$/)
  if (fenced) insert = fenced[1]
  insert = insert.replace(/[\x00]/g, '').slice(0, insertLimit)
  if (!insert) return []
  if (insert.includes(options.apiKey)) throw new Error('The provider echoed the configured key.')
  return [{ id: randomUUID(), text: insert, range: { start: at, end: at }, version: document.version }]
}
