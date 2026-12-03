import type { KeyObject } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import type { LearnAssetDigest, LearnManifest, SignedLearnManifest } from '../../shared/learn'
import { assetMatches, isUnsafeContentPath, verifySignedManifest } from './content-verify'

/** On-disk, integrity-checked cache for Ion Learn content under userData. The
 *  cached manifest signature is re-verified on every read, and every cached
 *  asset is re-checked against the manifest digest before use, so a corrupted
 *  or tampered cache file is rejected rather than trusted. */
export class LearnContentCache {
  constructor(private readonly root: string, private readonly publicKey: KeyObject) {}

  private manifestFile(): string { return join(this.root, 'manifest.json') }
  private assetFile(path: string): string {
    if (isUnsafeContentPath(path)) throw new Error('Unsafe content path.')
    return join(this.root, 'files', path)
  }

  /** The last-good manifest, re-verified; undefined if absent or no longer valid. */
  async readManifest(): Promise<LearnManifest | undefined> {
    try {
      const signed = JSON.parse(await readFile(this.manifestFile(), 'utf8')) as SignedLearnManifest
      return verifySignedManifest(signed, this.publicKey)
    } catch { return undefined }
  }

  async saveManifest(signed: SignedLearnManifest): Promise<void> {
    await mkdir(this.root, { recursive: true, mode: 0o700 })
    await this.atomicWrite(this.manifestFile(), Buffer.from(JSON.stringify(signed), 'utf8'))
  }

  /** Read a cached asset, returning its bytes only if they still match `digest`. */
  async readAsset(path: string, digest: LearnAssetDigest): Promise<Uint8Array | undefined> {
    try {
      const bytes = await readFile(this.assetFile(path))
      return assetMatches(bytes, digest) ? bytes : undefined
    } catch { return undefined }
  }

  /** Persist an asset that has already been verified against the manifest. */
  async saveAsset(path: string, bytes: Uint8Array): Promise<void> {
    const file = this.assetFile(path)
    await mkdir(dirname(file), { recursive: true, mode: 0o700 })
    await this.atomicWrite(file, bytes)
  }

  async clear(): Promise<void> {
    await rm(this.root, { recursive: true, force: true })
  }

  private async atomicWrite(path: string, bytes: Uint8Array): Promise<void> {
    const temp = join(dirname(path), '.' + randomUUID() + '.tmp')
    try {
      await writeFile(temp, bytes, { mode: 0o600 })
      await rename(temp, path)
    } finally {
      await rm(temp, { force: true }).catch(() => undefined)
    }
  }
}
