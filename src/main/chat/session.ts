import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  ChatContextRef, ChatConversation, ChatConversationSummary, ChatMessage, ChatStreamEvent,
} from '../../shared/chat'
import { maxChatContextBytes, maxChatMessageBytes } from '../../shared/chat'
import { containsRecognizableCredential } from '../copilot/boundary'
import type { ChatTurn } from './provider'

/**
 * Local-only Ion Chat conversation store and turn orchestrator. Conversations
 * live as one JSON file each under userData/chat/; nothing is uploaded except
 * the user's own messages and explicitly attached context. The assistant reply
 * is streamed to the renderer via the injected emit callback.
 */

const maxConversations = 200
const maxMessages = 200
const idPattern = /^[0-9a-f-]{36}$/

function clampText(text: string, limit: number): string {
  const buffer = Buffer.from(text, 'utf8')
  return buffer.byteLength <= limit ? text : buffer.subarray(0, limit).toString('utf8').replace(/�+$/, '')
}

/** Drop secret-looking context and bound each attachment's size. */
function sanitizeContext(context: unknown): ChatContextRef[] {
  if (!Array.isArray(context)) return []
  const kinds = new Set(['selection', 'file', 'diagnostic', 'concept'])
  return context.slice(0, 8).flatMap((value) => {
    const ref = value as Record<string, unknown>
    if (!ref || typeof ref.text !== 'string' || typeof ref.label !== 'string' || !kinds.has(ref.kind as string)) return []
    if (containsRecognizableCredential(ref.text)) return []
    return [{ kind: ref.kind as ChatContextRef['kind'], label: clampText(ref.label, 256), text: clampText(ref.text, maxChatContextBytes), ...(typeof ref.language === 'string' ? { language: clampText(ref.language, 40) } : {}) }]
  })
}

function foldContext(prompt: string, context: readonly ChatContextRef[]): string {
  if (context.length === 0) return prompt
  const blocks = context.map((ref) => `### ${ref.label} (${ref.kind})\n\`\`\`${ref.language ?? ''}\n${ref.text}\n\`\`\``).join('\n\n')
  return `${prompt}\n\n--- Attached context (provided by the user) ---\n${blocks}`
}

function validConversation(value: unknown): ChatConversation | undefined {
  if (!value || typeof value !== 'object') return undefined
  const c = value as Record<string, unknown>
  if (typeof c.id !== 'string' || !idPattern.test(c.id) || typeof c.title !== 'string' || !Array.isArray(c.messages)) return undefined
  const messages = c.messages.filter((m): m is ChatMessage => Boolean(m) && typeof m === 'object'
    && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && typeof m.id === 'string').slice(0, maxMessages)
  return { id: c.id, title: clampText(c.title, 120), createdAt: Number(c.createdAt) || Date.now(), updatedAt: Number(c.updatedAt) || Date.now(), messages }
}

export class ChatSessionManager {
  private active = new Map<string, AbortController>()

  constructor(
    private readonly dir: string,
    private readonly stream: (turns: ChatTurn[], onDelta: (text: string) => void, signal: AbortSignal) => Promise<string>,
  ) {}

  private file(id: string): string { return join(this.dir, id + '.json') }

  private async readConversation(id: string): Promise<ChatConversation | undefined> {
    if (!idPattern.test(id)) return undefined
    try { return validConversation(JSON.parse(await readFile(this.file(id), 'utf8'))) } catch { return undefined }
  }

  private async write(conversation: ChatConversation): Promise<void> {
    await mkdir(this.dir, { recursive: true, mode: 0o700 })
    const temp = join(this.dir, '.' + randomUUID() + '.tmp')
    try { await writeFile(temp, JSON.stringify(conversation), { mode: 0o600 }); await rename(temp, this.file(conversation.id)) }
    finally { await rm(temp, { force: true }).catch(() => undefined) }
  }

  async list(): Promise<ChatConversationSummary[]> {
    let names: string[]
    try { names = (await readdir(this.dir)).filter((name) => idPattern.test(name.replace(/\.json$/, '')) && name.endsWith('.json')) }
    catch { return [] }
    const all = (await Promise.all(names.map((name) => this.readConversation(name.replace(/\.json$/, ''))))).filter((c): c is ChatConversation => Boolean(c))
    return all.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, maxConversations).map((c) => ({ id: c.id, title: c.title, updatedAt: c.updatedAt }))
  }

  open(id: string): Promise<ChatConversation | null> {
    return this.readConversation(id).then((c) => c ?? null)
  }

  async start(): Promise<ChatConversation> {
    const now = Date.now()
    const conversation: ChatConversation = { id: randomUUID(), title: 'New chat', createdAt: now, updatedAt: now, messages: [] }
    await this.write(conversation)
    return conversation
  }

  async rename(id: string, title: string): Promise<ChatConversationSummary[]> {
    const conversation = await this.readConversation(id)
    if (conversation) { conversation.title = clampText(String(title), 120) || conversation.title; conversation.updatedAt = Date.now(); await this.write(conversation) }
    return this.list()
  }

  async remove(id: string): Promise<void> {
    this.active.get(id)?.abort()
    if (idPattern.test(id)) await rm(this.file(id), { force: true })
  }

  cancel(id: string): void { this.active.get(id)?.abort() }

  /** Append the user turn, stream the assistant reply (emitting events), and persist. */
  async send(request: unknown, emit: (event: ChatStreamEvent) => void): Promise<{ messageId: string }> {
    const value = request as Record<string, unknown>
    const conversationId = String(value?.conversationId ?? '')
    const prompt = typeof value?.prompt === 'string' ? clampText(value.prompt.trim(), maxChatMessageBytes) : ''
    if (!prompt) throw new Error('Enter a message to send.')
    const conversation = await this.readConversation(conversationId)
    if (!conversation) throw new Error('This conversation is no longer available.')
    if (this.active.has(conversationId)) throw new Error('Wait for the current reply to finish.')

    const context = sanitizeContext(value.context)
    const now = Date.now()
    const userMessage: ChatMessage = { id: randomUUID(), role: 'user', content: prompt, createdAt: now, ...(context.length ? { context } : {}) }
    const assistant: ChatMessage = { id: randomUUID(), role: 'assistant', content: '', createdAt: now + 1 }
    conversation.messages = [...conversation.messages.slice(-(maxMessages - 2)), userMessage, assistant]
    if (conversation.title === 'New chat') conversation.title = clampText(prompt.replace(/\s+/g, ' '), 60)
    conversation.updatedAt = now
    await this.write(conversation)

    const turns: ChatTurn[] = conversation.messages.slice(0, -1).map((message) =>
      message.role === 'user' ? { role: 'user' as const, content: foldContext(message.content, message.context ?? []) } : { role: 'assistant' as const, content: message.content })

    const controller = new AbortController()
    this.active.set(conversationId, controller)
    let answer = ''
    try {
      answer = await this.stream(turns, (text) => { answer += text; emit({ conversationId, messageId: assistant.id, delta: text }); }, controller.signal)
      assistant.content = answer
      emit({ conversationId, messageId: assistant.id, done: true })
    } catch (error) {
      const message = error instanceof Error ? error.message : 'The reply could not be completed.'
      assistant.content = answer
      assistant.error = message
      emit({ conversationId, messageId: assistant.id, error: message })
    } finally {
      this.active.delete(conversationId)
      conversation.updatedAt = Date.now()
      await this.write(conversation).catch(() => undefined)
    }
    return { messageId: assistant.id }
  }
}
