import type { BrowserWindow } from 'electron'
import type { LeetCodeFilters, LeetCodeHelpKind } from '../../shared/leetcode'
import type { ProviderVault } from '../projects/provider'
import type { LeetCodeSession } from './leetcode-session'

type Handle = <T>(channel: string, operation: (target: BrowserWindow, ...args: unknown[]) => T) => void
interface LeetcodeIpcDeps { vault(): Promise<ProviderVault> }

let sessionInstance: Promise<LeetCodeSession> | undefined
function session(): Promise<LeetCodeSession> {
  return sessionInstance ??= import('./leetcode-session').then(({ LeetCodeSession }) => new LeetCodeSession())
}
async function client() {
  const { LeetCodeClient } = await import('./leetcode-client')
  return new LeetCodeClient(await session())
}

let aiController: AbortController | undefined

/** Registers the LeetCode IPC surface. Session auth + all network work live in this service boundary, not index.ts. */
export function registerLeetcodeIpc(handle: Handle, deps: LeetcodeIpcDeps): void {
  handle('leetcode-status', async () => (await session()).status())
  handle('leetcode-sign-in', async target => (await session()).signIn(target))
  handle('leetcode-sign-out', async () => (await session()).signOut())
  handle('leetcode-list', async (_target, filters) => (await client()).list((filters ?? {}) as LeetCodeFilters))
  handle('leetcode-get', async (_target, slug) => (await client()).get(String(slug)))
  handle('leetcode-run', async (_target, slug, langSlug, code, input) =>
    (await client()).run(String(slug), String(langSlug), String(code), String(input ?? '')))
  handle('leetcode-submit', async (_target, slug, langSlug, code) =>
    (await client()).submit(String(slug), String(langSlug), String(code)))
  handle('leetcode-ai-help', async (_target, kind, input) => {
    aiController?.abort(new Error('Superseded by a new AI help request.'))
    const controller = new AbortController()
    aiController = controller
    try {
      const { requestLeetcodeHelp } = await import('./leetcode-ai')
      return await requestLeetcodeHelp(await deps.vault(), kind as LeetCodeHelpKind,
        (input ?? {}) as { title: string; statement: string; code: string; language: string }, controller.signal)
    } finally { if (aiController === controller) aiController = undefined }
  })
}
