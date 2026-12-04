import type { KeyObject } from 'node:crypto'
import type { LearnAssetDigest, LearnCatalog, LearnCourse, LearnManifest } from '../../shared/learn'
import type { LearnContentCache } from './content-cache'
import { assetMatches, isUnsafeContentPath, verifySignedManifest } from './content-verify'

/**
 * Fetches Ion Learn content from the signed content host, verifying the manifest
 * signature and every asset's SHA-256 before use, and caching verified bytes for
 * offline use. Hardened like the updater: HTTPS-only, host-allowlisted,
 * redirect:'error', timed, and size-bounded.
 */

/** Content is published to a dedicated branch of this repo and served read-only via GitHub Raw. */
export const CONTENT_BASE_URL = 'https://raw.githubusercontent.com/Vaddi-Srisanth/Ion_IDE/ion-learn-content/'
const contentHosts = new Set(['raw.githubusercontent.com'])
const maxManifestBytes = 2 * 1024 * 1024
const maxAssetBytes = 8 * 1024 * 1024
const requestTimeoutMs = 15_000

export class LearnContentUnavailable extends Error {}

export class LearnContentClient {
  private manifest?: LearnManifest
  constructor(
    private readonly cache: LearnContentCache,
    private readonly publicKey: KeyObject,
    private readonly baseUrl: string = CONTENT_BASE_URL,
    private readonly request: typeof fetch = fetch,
  ) {}

  private url(path: string): URL {
    if (isUnsafeContentPath(path)) throw new Error('Unsafe content path.')
    const url = new URL(path, this.baseUrl)
    if (url.protocol !== 'https:' || !contentHosts.has(url.hostname) || url.username || url.password || url.port) {
      throw new Error('Content host is not allowed.')
    }
    if (!url.pathname.startsWith(new URL(this.baseUrl).pathname)) throw new Error('Content path escaped the base URL.')
    return url
  }

  private async download(path: string, limit: number): Promise<Uint8Array> {
    const target = this.url(path) // validates host/path up front; a config error must not look like an outage
    let response: Response
    try {
      response = await this.request(target, {
        redirect: 'error', signal: AbortSignal.timeout(requestTimeoutMs),
        headers: { Accept: 'application/octet-stream', 'User-Agent': 'Ion IDE Learn' },
      })
    } catch { throw new LearnContentUnavailable('Could not reach the Ion Learn content host.') }
    if (!response.ok || !response.body) {
      await response.body?.cancel().catch(() => undefined)
      throw new LearnContentUnavailable(`Content host returned HTTP ${response.status}.`)
    }
    const reader = response.body.getReader()
    const parts: Uint8Array[] = []
    let bytes = 0
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        bytes += value.byteLength
        if (bytes > limit) throw new Error('Content response exceeded its size limit.')
        parts.push(value)
      }
    } finally { await reader.cancel().catch(() => undefined) }
    return Buffer.concat(parts, bytes)
  }

  /** Refresh the manifest from the host when possible, verify it, and adopt it
   *  when newer than the cache. Falls back to the last-good cached manifest when
   *  offline. Throws LearnContentUnavailable only when neither is available. */
  async refresh(): Promise<LearnManifest> {
    const cached = await this.cache.readManifest()
    try {
      const signed = JSON.parse(Buffer.from(await this.download('manifest.json', maxManifestBytes)).toString('utf8'))
      const fresh = verifySignedManifest(signed, this.publicKey)
      if (!cached || fresh.contentVersion !== cached.contentVersion) await this.cache.saveManifest(signed)
      this.manifest = fresh
      return fresh
    } catch (error) {
      if (cached) { this.manifest = cached; return cached }
      if (error instanceof LearnContentUnavailable) throw error
      throw new LearnContentUnavailable('No verified Ion Learn content is available yet. Connect to load courses.')
    }
  }

  private async manifestNow(): Promise<LearnManifest> {
    return this.manifest ?? (await this.cache.readManifest()) ?? this.refresh()
  }

  async catalog(): Promise<LearnCatalog> {
    return (await this.manifestNow()).catalog
  }

  private async fetchVerified(path: string, digest: LearnAssetDigest): Promise<Uint8Array> {
    const cachedBytes = await this.cache.readAsset(path, digest)
    if (cachedBytes) return cachedBytes
    const bytes = await this.download(path, Math.min(maxAssetBytes, Math.max(digest.bytes, 1)))
    if (!assetMatches(bytes, digest)) throw new Error('Downloaded Ion Learn content failed its checksum.')
    await this.cache.saveAsset(path, bytes)
    return bytes
  }

  /** Fetch and parse a JSON content file (e.g. a course) named in the manifest. */
  async json<T>(path: string): Promise<T> {
    const manifest = await this.manifestNow()
    const digest = manifest.files[path]
    if (!digest) throw new Error('Requested content is not listed in the signed manifest.')
    const bytes = await this.fetchVerified(path, digest)
    return JSON.parse(Buffer.from(bytes).toString('utf8')) as T
  }

  course(id: string): Promise<LearnCourse> {
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(id)) throw new Error('Unknown course.')
    return this.json<LearnCourse>(`courses/${id}.json`)
  }

  /** Raw verified bytes for a binary asset (e.g. a diagram), with its media type. */
  async asset(path: string): Promise<{ bytes: Uint8Array; mediaType: string }> {
    const manifest = await this.manifestNow()
    const digest = manifest.files[path]
    if (!digest) throw new Error('Requested asset is not listed in the signed manifest.')
    const bytes = await this.fetchVerified(path, digest)
    const mediaType = path.endsWith('.svg') ? 'image/svg+xml' : path.endsWith('.png') ? 'image/png'
      : path.endsWith('.webp') ? 'image/webp' : 'application/octet-stream'
    return { bytes, mediaType }
  }
}
