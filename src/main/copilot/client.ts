import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import type { CopilotAccountStatus, CopilotDocument, CopilotInlineCompletion, CopilotPosition, CopilotSignInStart, CopilotStatus } from '../../shared/copilot'
import { checkedCopilotDocument, checkedCopilotPosition, containsRecognizableCredential } from './boundary'
export type { CopilotDocument, CopilotInlineCompletion, CopilotPosition, CopilotStatus } from '../../shared/copilot'

export interface CopilotTransport {
  request(method: string, params: unknown, timeoutMs?: number, signal?: AbortSignal): Promise<unknown>
  notify(method: string, params: unknown): Promise<void>
  onNotification(method: string, handler: (params: unknown) => void): { dispose(): void }
  onRequest?(method: string, handler: (params: unknown) => Promise<unknown>): { dispose(): void }
  stop(): Promise<void>
}

const itemLimit = 5
const itemTextLimit = 16 * 1024
const identityCommand = 'github.copilot.didAcceptCompletionItem'
const deviceFlowTimeout = 15 * 60_000
const validAccountStatus = new Set(['OK', 'MaybeOK', 'AlreadySignedIn', 'SignedIn', 'NotAuthorized', 'NotSignedIn'])
const statusMessages: Record<CopilotStatus['kind'], string> = {
  Normal: 'GitHub Copilot is ready.',
  Warning: 'GitHub Copilot reported a temporary issue.',
  Error: 'GitHub Copilot is not signed in or authorized.',
  Inactive: 'GitHub Copilot is unavailable for this file.',
}

function object(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

function position(value: unknown): CopilotPosition | undefined {
  const row = object(value)
  if (!row || !Number.isSafeInteger(row.line) || (row.line as number) < 0
    || !Number.isSafeInteger(row.character) || (row.character as number) < 0) return
  return { line: row.line as number, character: row.character as number }
}

function validRange(value: unknown): { start: CopilotPosition; end: CopilotPosition } | undefined {
  const row = object(value), start = position(row?.start), end = position(row?.end)
  if (!start || !end || start.line !== end.line || start.character > end.character) return
  return { start, end }
}

function validAcceptanceCommand(value: unknown): { command: string; arguments: unknown[] } | undefined {
  const row = object(value)
  if (row?.command !== identityCommand || !Array.isArray(row.arguments) || row.arguments.length !== 1
    || typeof row.arguments[0] !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(row.arguments[0])) return
  return { command: identityCommand, arguments: [...row.arguments] }
}

/**
 * A narrow client for GitHub's documented Copilot Language Server protocol.
 * It synchronizes only the active document and never accepts server workspace edits.
 * Callers must create the client only after an explicit Copilot sharing review.
 */
export class CopilotLanguageClient {
  private readonly statusListener: { dispose(): void }
  private readonly showDocumentListener?: { dispose(): void }
  private statusValue: CopilotStatus = { kind: 'Error', message: 'Not signed in to GitHub Copilot.', busy: false }
  private document?: CopilotDocument
  private documentQueue = Promise.resolve()
  private active?: AbortController
  private signIn?: { controller: AbortController; userCode?: string; executing: boolean; browserOpened: boolean }
  private readonly completions = new Map<string, { item: Record<string, unknown>; command?: { command: string; arguments: unknown[] }; version: number }>()
  private closed = false

  constructor(private readonly transport: CopilotTransport, private readonly onStatus?: (status: CopilotStatus) => void,
    openDeviceLogin?: () => Promise<void>) {
    this.statusListener = transport.onNotification('didChangeStatus', value => {
      const row = object(value)
      if (!row || typeof row.kind !== 'string' || !Object.hasOwn(statusMessages, row.kind)) return
      const kind = row.kind as CopilotStatus['kind']
      this.statusValue = { kind, message: statusMessages[kind], busy: row.busy === true }
      this.onStatus?.({ ...this.statusValue })
    })
    if (openDeviceLogin) this.showDocumentListener = transport.onRequest?.('window/showDocument', async value => {
      const flow = this.signIn
      const row = object(value)
      if (!flow?.executing || flow.controller.signal.aborted || flow.browserOpened || typeof row?.uri !== 'string') return { success: false }
      let url: URL
      try { url = new URL(row.uri) } catch { return { success: false } }
      if (url.origin !== 'https://github.com' || url.pathname !== '/login/device' || url.username || url.password || url.hash
        || (url.search && (url.searchParams.size !== 1 || url.searchParams.get('user_code') !== flow.userCode))) return { success: false }
      flow.browserOpened = true
      try { await openDeviceLogin(); return { success: true } } catch { return { success: false } }
    })
  }

  status(): CopilotStatus { return { ...this.statusValue } }

  /** Check local authorization or confirm server-side Copilot access without returning credentials. */
  async checkStatus(signal?: AbortSignal, scope: 'local' | 'entitlement' = 'local'): Promise<CopilotAccountStatus> {
    const value = object(await this.transport.request('checkStatus', { options: { localChecksOnly: scope === 'local' } }, 5000, signal))
    if (typeof value?.status !== 'string' || !validAccountStatus.has(value.status)) throw new Error('GitHub Copilot returned an invalid account status.')
    const user = typeof value.user === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(value.user) && !containsRecognizableCredential(value.user)
      ? value.user : undefined
    return { status: value.status, ...(user ? { user } : {}) }
  }

  private async confirmEntitlement(signal: AbortSignal): Promise<CopilotAccountStatus> {
    try {
      const entitlement = await this.checkStatus(signal, 'entitlement')
      signal.throwIfAborted()
      return entitlement
    } catch {
      signal.throwIfAborted()
      throw new Error('GitHub authorization completed, but Ion could not verify Copilot access.')
    }
  }

  async refreshAccountStatus(signal: AbortSignal): Promise<CopilotStatus> {
    let account: CopilotAccountStatus | undefined
    try {
      const local = await this.checkStatus(signal)
      account = local.status === 'NotSignedIn' ? local : await this.confirmEntitlement(signal)
    } catch { /* A failed check leaves entitlement unconfirmed. */ }
    if (signal.aborted || this.closed) return this.status()
    if (account?.status === 'OK') this.statusValue = { kind: 'Normal', message: statusMessages.Normal, busy: false }
    else if (account?.status === 'NotSignedIn') this.statusValue = { kind: 'Error', message: 'Sign in to GitHub Copilot from the command palette.', busy: false }
    else if (account?.status === 'NotAuthorized') this.statusValue = { kind: 'Error', message: 'This GitHub account is not authorized to use Copilot.', busy: false }
    else this.statusValue = { kind: 'Warning', message: 'Ion could not confirm GitHub Copilot access.', busy: false }
    return this.status()
  }

  /** Begins the official device flow and retains the server command in main only. */
  async beginSignIn(signal?: AbortSignal): Promise<CopilotSignInStart> {
    if (this.closed || this.signIn) throw new Error('GitHub Copilot is already signing in or is disabled.')
    const flow = { controller: new AbortController(), userCode: undefined as string | undefined, executing: false, browserOpened: false }
    this.signIn = flow
    const combined = signal ? AbortSignal.any([flow.controller.signal, signal]) : flow.controller.signal
    try {
      const value = object(await this.transport.request('signIn', {}, 10_000, combined))
      combined.throwIfAborted()
      if (value?.status === 'AlreadySignedIn' && value.userCode === undefined && value.command === undefined) {
        try { return { account: await this.confirmEntitlement(combined) } }
        finally { if (this.signIn === flow) this.signIn = undefined }
      }
      const command = object(value?.command)
      if (typeof value?.userCode !== 'string' || !/^[A-Z0-9-]{4,16}$/.test(value.userCode)
        || command?.command !== 'github.copilot.finishDeviceFlow'
        || !Array.isArray(command.arguments) || command.arguments.length !== 0) {
        throw new Error('GitHub Copilot returned an invalid sign-in request.')
      }
      flow.userCode = value.userCode
      return { userCode: value.userCode }
    } catch (error) {
      if (this.signIn === flow) this.signIn = undefined
      throw error
    }
  }

  /** Completes only the command returned by the official sign-in request. */
  async finishSignIn(signal?: AbortSignal): Promise<CopilotAccountStatus> {
    const flow = this.signIn
    if (!flow?.userCode || flow.executing) throw new Error('Start Copilot sign-in before completing it.')
    flow.executing = true
    const deadline = AbortSignal.timeout(deviceFlowTimeout)
    const combined = AbortSignal.any([flow.controller.signal, deadline, ...(signal ? [signal] : [])])
    try {
      await this.transport.request('workspace/executeCommand',
        { command: 'github.copilot.finishDeviceFlow', arguments: [] }, deviceFlowTimeout, combined)
      for (;;) {
        combined.throwIfAborted()
        const status = await this.checkStatus(combined)
        combined.throwIfAborted()
        if (status.status !== 'NotSignedIn') return await this.confirmEntitlement(combined)
        await delay(1000, undefined, { signal: combined })
      }
    } catch (error) {
      if (deadline.aborted) throw new Error('GitHub Copilot sign-in expired. Start a new sign-in.')
      if (combined.aborted) throw new Error('GitHub Copilot sign-in was cancelled.')
      throw error
    } finally { if (this.signIn === flow) this.signIn = undefined }
  }

  async signOut(signal?: AbortSignal): Promise<{ status: string; user?: string }> {
    if (this.signIn) throw new Error('Cancel the current GitHub Copilot sign-in before signing out.')
    await this.closeDocument()
    await this.transport.request('signOut', {}, 10_000, signal)
    return this.checkStatus(signal)
  }

  async complete(documentValue: CopilotDocument, at: CopilotPosition, triggerKind: 1 | 2,
    signal?: AbortSignal): Promise<CopilotInlineCompletion[]> {
    if (this.closed) throw new Error('GitHub Copilot is not active.')
    if (signal?.aborted || this.signIn) return []
    const document = checkedCopilotDocument(documentValue)
    at = checkedCopilotPosition(document, at)
    this.cancelCompletion()
    const controller = new AbortController()
    this.active = controller
    const abort = () => controller.abort(signal?.reason)
    signal?.addEventListener('abort', abort, { once: true })
    if (signal?.aborted) controller.abort(signal.reason)
    try {
      await this.queueDocument(async () => {
        if (!controller.signal.aborted) await this.synchronizeDocument(document, controller.signal)
      })
      if (controller.signal.aborted) return []
      const response = object(await this.transport.request('textDocument/inlineCompletion', {
        textDocument: { uri: document.uri, version: document.version }, position: at,
        context: { triggerKind }, formattingOptions: { tabSize: 4, insertSpaces: true },
      }, 3000, controller.signal))
      if (controller.signal.aborted || this.document?.uri !== document.uri || this.document.version !== document.version) return []
      if (!Array.isArray(response?.items)) return []
      const result: CopilotInlineCompletion[] = []
      const length = document.text.split(/\r\n|\r|\n/)[at.line].length
      for (const raw of response.items.slice(0, itemLimit)) {
        const item = object(raw), range = validRange(item?.range)
        const insertText = typeof item?.insertText === 'string' && Buffer.byteLength(item.insertText) <= itemTextLimit
          && !item.insertText.includes('\0') && !containsRecognizableCredential(item.insertText) ? item.insertText : undefined
        if (!item || !range || insertText === undefined || !insertText || range.start.line !== at.line || range.end.line !== at.line
          || range.start.character > at.character || range.end.character < at.character
          || range.end.character > length) continue
        const id = randomUUID(), command = validAcceptanceCommand(item.command)
        this.completions.set(id, { item, ...(command && { command }), version: document.version })
        while (this.completions.size > 32) this.completions.delete(this.completions.keys().next().value!)
        result.push({ id, text: insertText, range, version: document.version })
      }
      return result
    } catch (error) {
      if (controller.signal.aborted) return []
      throw error
    } finally {
      signal?.removeEventListener('abort', abort)
      if (this.active === controller) this.active = undefined
    }
  }

  async shown(id: string): Promise<void> {
    const selected = this.completions.get(id)
    if (selected && this.document?.version === selected.version) await this.transport.notify('textDocument/didShowCompletion', { item: selected.item })
  }

  async partiallyAccepted(id: string, acceptedLength: number): Promise<void> {
    const selected = this.completions.get(id)
    if (!selected || this.document?.version !== selected.version || !Number.isSafeInteger(acceptedLength)
      || acceptedLength < 1 || acceptedLength > Buffer.byteLength(String(selected.item.insertText), 'utf16le') / 2) return
    await this.transport.notify('textDocument/didPartiallyAcceptCompletion', { item: selected.item, acceptedLength })
  }

  async accepted(id: string): Promise<void> {
    const selected = this.completions.get(id)
    this.completions.delete(id)
    if (!selected || this.document?.version !== selected.version || !selected.command) return
    await this.transport.request('workspace/executeCommand', selected.command, 3000)
  }

  cancelCompletion(): void {
    this.active?.abort(new Error('Copilot completion superseded.'))
    this.completions.clear()
  }

  private queueDocument(action: () => Promise<void>): Promise<void> {
    const next = this.documentQueue.then(action)
    this.documentQueue = next.catch(() => undefined)
    return next
  }

  private async synchronizeDocument(document: CopilotDocument, signal: AbortSignal): Promise<void> {
    if (this.document?.uri !== document.uri || this.document.languageId !== document.languageId) {
      await this.closeSynchronizedDocument()
      if (signal.aborted) return
      await this.transport.notify('textDocument/didOpen', { textDocument: document })
      this.document = document
      await this.transport.notify('textDocument/didFocus', { textDocument: { uri: document.uri } })
      return
    }
    if (document.version < this.document.version) throw new Error('Copilot document version moved backwards.')
    if (document.version === this.document.version) {
      if (document.text !== this.document.text) throw new Error('Copilot source changed without a new editor version.')
      return
    }
    const lines = this.document.text.split(/\r\n|\r|\n/)
    await this.transport.notify('textDocument/didChange', {
      textDocument: { uri: document.uri, version: document.version },
      contentChanges: [{ range: { start: { line: 0, character: 0 },
        end: { line: lines.length - 1, character: lines.at(-1)!.length } }, text: document.text }],
    })
    this.document = document
  }

  async closeDocument(): Promise<void> {
    this.cancelCompletion()
    await this.queueDocument(() => this.closeSynchronizedDocument())
  }

  private async closeSynchronizedDocument(): Promise<void> {
    const document = this.document
    this.document = undefined
    this.completions.clear()
    if (document) await this.transport.notify('textDocument/didClose', { textDocument: { uri: document.uri } })
  }

  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    this.signIn?.controller.abort(new Error('GitHub Copilot sign-in was cancelled.'))
    this.cancelCompletion()
    this.statusListener.dispose()
    this.showDocumentListener?.dispose()
    // Start stopping the owned process even if an earlier pipe write is awaiting backpressure.
    const closing = this.closeDocument()
    const [, stopped] = await Promise.allSettled([closing, this.transport.stop()])
    if (stopped.status === 'rejected') throw stopped.reason
  }
}
