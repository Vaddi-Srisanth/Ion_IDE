import { BrowserWindow, safeStorage, session as electronSession } from 'electron'
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { LeetCodeStatus } from '../../shared/leetcode'

const ORIGIN = 'https://leetcode.com'
const LOGIN_URL = ORIGIN + '/accounts/login/'
const PARTITION = 'persist:ion-leetcode'
const responseLimit = 2 * 1024 * 1024

interface Credentials { session: string; csrf: string }

/**
 * Owns the user's own LeetCode sign-in. The session cookie is captured from a
 * dedicated login window, encrypted with the OS credential store, and kept only
 * in the main process. It is never exposed to the renderer — only the resulting
 * authenticated request results are.
 */
export class LeetCodeSession {
  private credentials: Credentials | null = null
  private loaded = false
  private signInWindow: BrowserWindow | null = null

  constructor(private readonly path: string) {}

  private async load(): Promise<void> {
    if (this.loaded) return
    this.loaded = true
    try {
      const raw = await readFile(this.path)
      if (raw.byteLength > 64 * 1024) return
      const plain = safeStorage.isEncryptionAvailable()
        ? safeStorage.decryptString(raw)
        : raw.toString('utf-8')
      const value = JSON.parse(plain) as Partial<Credentials>
      if (typeof value?.session === 'string' && typeof value.csrf === 'string' && value.session && value.csrf) {
        this.credentials = { session: value.session, csrf: value.csrf }
      }
    } catch { /* no stored session */ }
  }

  private async persist(credentials: Credentials | null): Promise<void> {
    this.credentials = credentials
    await mkdir(dirname(this.path), { recursive: true, mode: 0o700 })
    if (!credentials) { await rm(this.path, { force: true }); return }
    const plain = JSON.stringify(credentials)
    const data = safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(plain) : Buffer.from(plain, 'utf-8')
    await writeFile(this.path, data, { mode: 0o600 })
  }

  async status(): Promise<LeetCodeStatus> {
    await this.load()
    if (!this.credentials) return { signedIn: false }
    try {
      const data = await this.graphql('query ionUserStatus { userStatus { username isSignedIn isPremium } }', {})
      const user = (data as { userStatus?: { username?: string; isSignedIn?: boolean; isPremium?: boolean } }).userStatus
      if (!user?.isSignedIn) { await this.persist(null); return { signedIn: false } }
      return { signedIn: true, user: user.username, premium: Boolean(user.isPremium) }
    } catch { return { signedIn: true } }
  }

  /** Opens a real LeetCode login window and captures the session cookie the user establishes. */
  async signIn(parent: BrowserWindow): Promise<LeetCodeStatus> {
    await this.load()
    if (this.signInWindow && !this.signInWindow.isDestroyed()) { this.signInWindow.focus(); throw new Error('A LeetCode sign-in window is already open.') }
    const partition = electronSession.fromPartition(PARTITION)
    const win = new BrowserWindow({
      parent, modal: false, width: 480, height: 680, title: 'Sign in to LeetCode', autoHideMenuBar: true,
      webPreferences: { partition: PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false },
    })
    this.signInWindow = win
    const captured = new Promise<Credentials | null>((resolve) => {
      let settled = false
      const finish = (value: Credentials | null) => { if (settled) return; settled = true; resolve(value) }
      const check = async () => {
        try {
          const cookies = await partition.cookies.get({ domain: '.leetcode.com' })
          const session = cookies.find(cookie => cookie.name === 'LEETCODE_SESSION')?.value
          const csrf = cookies.find(cookie => cookie.name === 'csrftoken')?.value
          if (session && csrf) finish({ session, csrf })
        } catch { /* keep waiting */ }
      }
      win.webContents.on('did-navigate', () => { void check() })
      win.webContents.on('did-navigate-in-page', () => { void check() })
      win.on('closed', () => finish(null))
      void check()
    })
    try { await win.loadURL(LOGIN_URL) } catch { /* user may still complete it */ }
    const credentials = await captured
    this.signInWindow = null
    if (!win.isDestroyed()) win.close()
    if (!credentials) { if (this.credentials) return this.status(); throw new Error('LeetCode sign-in was cancelled.') }
    await this.persist(credentials)
    return this.status()
  }

  async signOut(): Promise<LeetCodeStatus> {
    await this.load()
    await this.persist(null)
    try { await electronSession.fromPartition(PARTITION).clearStorageData({ storages: ['cookies'] }) } catch { /* best effort */ }
    return { signedIn: false }
  }

  private requireCredentials(): Credentials {
    if (!this.credentials) throw new Error('Sign in to LeetCode first.')
    return this.credentials
  }

  private headers(referer: string): Record<string, string> {
    const credentials = this.requireCredentials()
    return {
      'content-type': 'application/json',
      origin: ORIGIN,
      referer,
      'x-csrftoken': credentials.csrf,
      cookie: `LEETCODE_SESSION=${credentials.session}; csrftoken=${credentials.csrf}`,
      'user-agent': 'Mozilla/5.0 Ion IDE LeetCode Practice',
    }
  }

  async graphql(query: string, variables: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
    await this.load()
    const response = await this.fetchJson(ORIGIN + '/graphql', {
      method: 'POST', headers: this.headers(ORIGIN), body: JSON.stringify({ query, variables }),
    }, signal)
    const data = (response as { data?: unknown; errors?: unknown }).data
    if (!data) throw new Error('LeetCode returned no data. Your session may have expired — sign in again.')
    return data
  }

  /** POST to a LeetCode REST endpoint relative to a problem (interpret_solution / submit). */
  async post(path: string, referer: string, body: unknown, signal?: AbortSignal): Promise<unknown> {
    await this.load()
    return this.fetchJson(ORIGIN + path, { method: 'POST', headers: this.headers(referer), body: JSON.stringify(body) }, signal)
  }

  async getJson(path: string, referer: string, signal?: AbortSignal): Promise<unknown> {
    await this.load()
    return this.fetchJson(ORIGIN + path, { method: 'GET', headers: this.headers(referer) }, signal)
  }

  private async fetchJson(url: string, init: RequestInit, signal?: AbortSignal): Promise<unknown> {
    let response: Response
    try {
      response = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(20_000)]) })
    } catch {
      throw new Error('Could not reach LeetCode. Check your connection or sign in again.')
    }
    if (response.status === 401 || response.status === 403) { await this.persist(null); throw new Error('Your LeetCode session expired. Sign in again.') }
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
    try { return JSON.parse(chunks.join('') + decoder.decode()) }
    catch { throw new Error('LeetCode returned an unexpected response.') }
  }

  static storagePath(userData: string): string { return join(userData, 'leetcode', 'session.bin') }
}
