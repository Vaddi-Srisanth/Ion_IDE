import { BrowserWindow, session as electronSession, type Session } from 'electron'
import type { LeetCodeStatus } from '../../shared/leetcode'

const ORIGIN = 'https://leetcode.com'
const LOGIN_URL = ORIGIN + '/accounts/login/'
const PARTITION = 'persist:ion-leetcode'
const responseLimit = 2 * 1024 * 1024
// LeetCode plus the identity providers its login page federates to. The sign-in
// window may navigate only to these HTTPS hosts; everything else is blocked.
const authHosts = new Set(['leetcode.com', 'www.leetcode.com', 'accounts.google.com',
  'github.com', 'www.github.com', 'appleid.apple.com', 'www.linkedin.com', 'www.facebook.com'])
function authHost(url: string): boolean {
  try { const parsed = new URL(url); return parsed.protocol === 'https:' && authHosts.has(parsed.hostname) }
  catch { return false }
}

/**
 * Owns the user's own LeetCode sign-in through a dedicated, isolated, persistent
 * Electron partition session. The LEETCODE_SESSION cookie lives only in that
 * session's own cookie jar (managed and persisted by Electron, never read out,
 * stored, or copied by Ion). Requests go through `session.fetch`, so the jar
 * attaches credentials automatically; Ion only reads the non-secret `csrftoken`
 * cookie to echo it back in the header LeetCode requires. Nothing reaches the
 * renderer except authenticated request results.
 *
 * Integration method: Ion acts only as the signed-in user's own authenticated
 * client against LeetCode's public web endpoints. It never solves CAPTCHAs,
 * circumvents anti-bot protections, or bypasses premium gating — Premium content
 * is returned by LeetCode only when the user's own account is Premium.
 */
export class LeetCodeSession {
  private signInWindow: BrowserWindow | null = null

  private partition(): Session { return electronSession.fromPartition(PARTITION) }

  private async cookieValue(name: string): Promise<string | undefined> {
    try {
      const cookies = await this.partition().cookies.get({ domain: '.leetcode.com', name })
      return cookies.find(cookie => cookie.name === name)?.value
    } catch { return undefined }
  }

  private async hasSession(): Promise<boolean> {
    return Boolean(await this.cookieValue('LEETCODE_SESSION'))
  }

  async status(): Promise<LeetCodeStatus> {
    if (!await this.hasSession()) return { signedIn: false }
    try {
      const data = await this.graphql('query ionUserStatus { userStatus { username isSignedIn isPremium } }', {})
      const user = (data as { userStatus?: { username?: string; isSignedIn?: boolean; isPremium?: boolean } }).userStatus
      if (!user?.isSignedIn) return { signedIn: false }
      return { signedIn: true, user: user.username, premium: Boolean(user.isPremium) }
    } catch { return { signedIn: true } }
  }

  /** Opens a real LeetCode login window (its own sandboxed partition) and waits for the user to sign in. */
  async signIn(parent: BrowserWindow): Promise<LeetCodeStatus> {
    if (this.signInWindow && !this.signInWindow.isDestroyed()) { this.signInWindow.focus(); throw new Error('A LeetCode sign-in window is already open.') }
    const win = new BrowserWindow({
      parent, modal: false, width: 480, height: 680, title: 'Sign in to LeetCode', autoHideMenuBar: true,
      webPreferences: { partition: PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false },
    })
    this.signInWindow = win
    // Navigation isolation: confine the window to LeetCode + its login identity
    // providers; block other navigation, popups to other hosts, embedded webviews
    // and downloads. Nothing can be driven outside the sign-in flow.
    win.webContents.setWindowOpenHandler(({ url }) => authHost(url)
      ? { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true,
          webPreferences: { partition: PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false } } }
      : { action: 'deny' })
    const guardNavigation = (event: { preventDefault(): void }, url: string) => { if (!authHost(url)) event.preventDefault() }
    win.webContents.on('will-navigate', guardNavigation)
    win.webContents.on('will-redirect', guardNavigation)
    win.webContents.on('will-attach-webview', event => event.preventDefault())
    const blockDownload = (event: { preventDefault(): void }) => event.preventDefault()
    const partition = electronSession.fromPartition(PARTITION)
    partition.on('will-download', blockDownload)
    win.once('closed', () => partition.removeListener('will-download', blockDownload))
    const done = new Promise<boolean>((resolve) => {
      let settled = false
      const finish = (value: boolean) => { if (settled) return; settled = true; resolve(value) }
      const check = async () => { if (await this.hasSession() && await this.cookieValue('csrftoken')) finish(true) }
      win.webContents.on('did-navigate', () => { void check() })
      win.webContents.on('did-navigate-in-page', () => { void check() })
      win.on('closed', () => finish(false))
      void check()
    })
    try { await win.loadURL(LOGIN_URL) } catch { /* the user may still complete sign-in */ }
    const signedIn = await done
    this.signInWindow = null
    if (!win.isDestroyed()) win.close()
    if (!signedIn && !await this.hasSession()) throw new Error('LeetCode sign-in was cancelled.')
    return this.status()
  }

  async signOut(): Promise<LeetCodeStatus> {
    // Complete logout: clear the whole isolated partition (cookies, cache, storage,
    // IndexedDB, service workers), not only the session cookie.
    const partition = this.partition()
    try { await partition.clearStorageData() } catch { /* best effort */ }
    try { await partition.clearCache() } catch { /* best effort */ }
    return { signedIn: false }
  }

  private async headers(referer: string): Promise<Record<string, string>> {
    const csrf = await this.cookieValue('csrftoken')
    return {
      'content-type': 'application/json',
      accept: 'application/json',
      origin: ORIGIN,
      referer,
      ...(csrf ? { 'x-csrftoken': csrf } : {}),
      'user-agent': 'Mozilla/5.0 Ion IDE LeetCode Practice',
    }
  }

  async graphql(query: string, variables: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
    const response = await this.fetchJson(ORIGIN + '/graphql', {
      method: 'POST', headers: await this.headers(ORIGIN), body: JSON.stringify({ query, variables }),
    }, signal)
    const data = (response as { data?: unknown }).data
    if (!data) throw new Error('LeetCode returned no data. Your session may have expired — sign in again.')
    return data
  }

  async post(path: string, referer: string, body: unknown, signal?: AbortSignal): Promise<unknown> {
    return this.fetchJson(ORIGIN + path, { method: 'POST', headers: await this.headers(referer), body: JSON.stringify(body) }, signal)
  }

  async getJson(path: string, referer: string, signal?: AbortSignal): Promise<unknown> {
    return this.fetchJson(ORIGIN + path, { method: 'GET', headers: await this.headers(referer) }, signal)
  }

  private async fetchJson(url: string, init: RequestInit, signal?: AbortSignal): Promise<unknown> {
    let response: Response
    try {
      // session.fetch routes through the isolated partition jar, so the user's
      // own LEETCODE_SESSION cookie is attached by Electron, never handled by Ion.
      response = await this.partition().fetch(url, {
        ...init, credentials: 'include',
        signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(20_000)]),
      })
    } catch {
      throw new Error('Could not reach LeetCode. Check your connection or sign in again.')
    }
    if (response.status === 401 || response.status === 403) throw new Error('Your LeetCode session expired. Sign in again.')
    if (!response.ok) { await response.body?.cancel().catch(() => undefined); throw new Error('LeetCode returned HTTP ' + response.status + '.') }
    const reader = response.body?.getReader()
    if (!reader) throw new Error('LeetCode returned an empty response.')
    const decoder = new TextDecoder()
    const chunks: string[] = []
    let total = 0
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        total += value.byteLength
        if (total > responseLimit) throw new Error('A LeetCode response exceeded its size limit.')
        chunks.push(decoder.decode(value, { stream: true }))
      }
    } finally { await reader.cancel().catch(() => undefined); reader.releaseLock() }
    const text = chunks.join('') + decoder.decode()
    try { return JSON.parse(text) }
    catch { throw new Error('LeetCode returned an unexpected response. Your session may have expired — sign in again.') }
  }
}
