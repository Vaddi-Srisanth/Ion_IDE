export interface CopilotPosition { line: number; character: number }
export interface CopilotSourceDocument { path: string; languageId: string; version: number; text: string }
export interface CopilotDocument extends Omit<CopilotSourceDocument, 'path'> { uri: string }
export interface CopilotInlineCompletion { id: string; text: string; range: { start: CopilotPosition; end: CopilotPosition }; version: number }
export interface CopilotStatus { kind: 'Normal' | 'Error' | 'Warning' | 'Inactive'; message: string; busy: boolean }
export interface CopilotAccountStatus { status: string; user?: string }
export type CopilotSignInStart = { userCode: string } | { account: CopilotAccountStatus }
/** Additional open-file snippets sent only to a custom provider when multi-file context is opted into. */
export interface CopilotContextReference { path: string; languageId: string }
export interface CopilotContextFile extends Omit<CopilotContextReference, 'path'> { uri: string; text: string }

/** Which engine powers inline completions: official GitHub Copilot, or the user's own OpenAI-compatible key. */
export type CopilotProviderKind = 'github' | 'custom'

export interface CopilotBridge {
  activate(provider: CopilotProviderKind): Promise<CopilotStatus>
  /** Whether a custom OpenAI-compatible provider (endpoint + model + key) is configured. */
  customReady(): Promise<boolean>
  /** Verifies the configured custom provider with a minimal request. Rejects with a readable error. */
  testProvider(): Promise<{ ok: true; model: string }>
  cancelTest(): Promise<void>
  deactivate(): Promise<void>
  status(): Promise<CopilotStatus>
  /** Starts the device flow or checks access for an existing GitHub sign-in. */
  beginSignIn(): Promise<CopilotSignInStart>
  /** Resolves once the user authorizes on GitHub (polls the device flow); no manual confirmation needed. */
  finishSignIn(): Promise<CopilotAccountStatus>
  onDeactivated(listener: () => void): () => void
  signOut(): Promise<{ status: string; user?: string }>
  closeDocument(): Promise<void>
  complete(requestId: string, document: CopilotSourceDocument, position: CopilotPosition, triggerKind: 1 | 2, context?: CopilotContextReference[]): Promise<CopilotInlineCompletion[]>
  cancelCompletion(requestId: string): Promise<void>
  shown(id: string): Promise<void>
  partiallyAccepted(id: string, acceptedLength: number): Promise<void>
  accepted(id: string): Promise<void>
}
