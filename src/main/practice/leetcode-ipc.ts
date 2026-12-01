import type { BrowserWindow } from 'electron'
import type { LeetCodeFilters } from '../../shared/leetcode'
import type { LeetCodeSession } from './leetcode-session'

type Handle = <T>(channel: string, operation: (target: BrowserWindow, ...args: unknown[]) => T) => void

let sessionInstance: Promise<LeetCodeSession> | undefined
function session(): Promise<LeetCodeSession> {
  return sessionInstance ??= import('./leetcode-session').then(({ LeetCodeSession }) => new LeetCodeSession())
}
async function client() {
  const { LeetCodeClient } = await import('./leetcode-client')
  return new LeetCodeClient(await session())
}

/** Registers the LeetCode IPC surface. Session auth + all network work live in this service boundary, not index.ts. */
export function registerLeetcodeIpc(handle: Handle): void {
  handle('leetcode-status', async () => (await session()).status())
  handle('leetcode-sign-in', async target => (await session()).signIn(target))
  handle('leetcode-sign-out', async () => (await session()).signOut())
  handle('leetcode-list', async (_target, filters) => (await client()).list((filters ?? {}) as LeetCodeFilters))
  handle('leetcode-get', async (_target, slug) => (await client()).get(String(slug)))
  handle('leetcode-run', async (_target, slug, langSlug, code, input) =>
    (await client()).run(String(slug), String(langSlug), String(code), String(input ?? '')))
  handle('leetcode-submit', async (_target, slug, langSlug, code) =>
    (await client()).submit(String(slug), String(langSlug), String(code)))
}
