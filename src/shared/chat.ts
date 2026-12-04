/**
 * Ion Chat: an application-wide AI assistant backed by the user's configured
 * OpenAI-compatible provider (the same encrypted ProviderVault used by inline
 * completions and explanations). Conversations are local-only; only the user's
 * messages and any context they explicitly attach are sent to their provider.
 */

export type ChatRole = 'user' | 'assistant'

/** A piece of workspace context the user explicitly attaches to a message. */
export interface ChatContextRef {
  kind: 'selection' | 'file' | 'diagnostic' | 'concept'
  label: string
  text: string
  language?: string
}

export interface ChatMessage {
  id: string
  role: ChatRole
  content: string
  createdAt: number
  /** Context attached to a user message (shown to the user before sending). */
  context?: ChatContextRef[]
  /** Set on an assistant message that ended in an error. */
  error?: string
}

export interface ChatConversation {
  id: string
  title: string
  createdAt: number
  updatedAt: number
  messages: ChatMessage[]
}

export interface ChatConversationSummary {
  id: string
  title: string
  updatedAt: number
}

export interface ChatProviderStatus {
  configured: boolean
  model?: string
}

/** Streamed to the renderer as the assistant message is generated. */
export interface ChatStreamEvent {
  conversationId: string
  messageId: string
  delta?: string
  done?: boolean
  error?: string
}

export interface ChatSendRequest {
  conversationId: string
  prompt: string
  context: ChatContextRef[]
}

export interface ChatBridge {
  providerStatus(): Promise<ChatProviderStatus>
  list(): Promise<ChatConversationSummary[]>
  open(id: string): Promise<ChatConversation | null>
  start(): Promise<ChatConversation>
  /** Sends a user turn and streams the assistant reply via onStream; resolves with the assistant message id. */
  send(request: ChatSendRequest): Promise<{ messageId: string }>
  cancel(conversationId: string): Promise<void>
  remove(id: string): Promise<void>
  rename(id: string, title: string): Promise<ChatConversationSummary[]>
  onStream(listener: (event: ChatStreamEvent) => void): () => void
}

export const maxChatContextBytes = 16 * 1024
export const maxChatMessageBytes = 32 * 1024
