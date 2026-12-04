import type { ProviderVault } from '../projects/provider'
import { containsRecognizableCredential } from '../copilot/boundary'
import { readChatStream } from './stream'

/**
 * Streams a chat completion from the user's configured OpenAI-compatible
 * provider. Reuses the encrypted ProviderVault; the decrypted key never leaves
 * the main process and is never echoed back — outgoing turns are checked before
 * sending and the streamed answer is guarded (incrementally for the user's own
 * key) so a provider cannot leak it into the transcript.
 */

const apiKeyPattern = /^[A-Za-z0-9._~+/=-]{8,4096}$/
const systemPrompt = [
  'You are Ion, the built-in AI assistant inside the Ion IDE.',
  'Help the developer understand code, debug problems, and learn.',
  'Be concise and correct. Use fenced code blocks with a language tag for code, and prefer short runnable examples.',
  'Ground answers in any attached context; never invent file contents you were not shown.',
  'You cannot run code, access the file system, or change the user\'s project — explain what to do instead.',
].join(' ')

export interface ChatTurn { role: 'system' | 'user' | 'assistant'; content: string }

export async function chatProviderStatus(vault: ProviderVault): Promise<{ configured: boolean; model?: string }> {
  const settings = await vault.get()
  return settings.hasKey && settings.model ? { configured: true, model: settings.model } : { configured: false }
}

export async function streamChat(
  vault: ProviderVault, turns: readonly ChatTurn[], onDelta: (text: string) => void, signal: AbortSignal, request: typeof fetch = fetch,
): Promise<string> {
  const { settings, fingerprint } = await vault.reviewedIdentity()
  if (!settings.hasKey || !settings.model) throw new Error('Configure an AI provider (base URL, model, and API key) in Preferences to use Chat.')
  const options = await vault.unlock(settings, fingerprint)
  if (!apiKeyPattern.test(options.apiKey)) throw new Error('The saved provider key cannot be used.')
  if (turns.some((turn) => turn.content.includes(options.apiKey))) throw new Error('Remove the configured API key from your message before sending.')
  const messages: ChatTurn[] = [{ role: 'system', content: systemPrompt }, ...turns]
  signal.throwIfAborted()

  let response: Response
  try {
    response = await request(options.endpoint + '/chat/completions', {
      method: 'POST', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]),
      headers: { authorization: 'Bearer ' + options.apiKey, 'content-type': 'application/json' },
      body: JSON.stringify({ model: options.model, temperature: 0.2, store: false, stream: true, messages }),
    })
  } catch {
    throw new Error('Could not reach the AI provider — check the base URL, your network, or that the request was not cancelled.')
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined)
    if (response.status === 401 || response.status === 403) throw new Error('The provider rejected the API key (HTTP ' + response.status + ').')
    if (response.status === 404) throw new Error('The provider did not recognize the endpoint or model (HTTP 404).')
    throw new Error('The AI provider returned HTTP ' + response.status + '. Check the model ID and your plan.')
  }

  // Incrementally guard the user's own key: never emit a delta that would place
  // it (or a split of it already buffered) into the visible transcript.
  let accumulated = ''
  const guardedDelta = (text: string) => {
    accumulated += text
    if (accumulated.includes(options.apiKey)) throw new Error('The provider echoed the configured API key; the response was stopped.')
    onDelta(text)
  }
  const answer = await readChatStream(response, signal, guardedDelta)
  if (containsRecognizableCredential(answer)) throw new Error('The provider echoed a recognizable credential; the response was stopped.')
  return answer
}
