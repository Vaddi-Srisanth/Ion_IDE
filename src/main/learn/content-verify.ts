import { createHash, createPublicKey, verify as verifySignature, type KeyObject } from 'node:crypto'
import type { LearnAssetDigest, LearnManifest, SignedLearnManifest } from '../../shared/learn'

/**
 * Trust boundary for Ion Learn content. Nothing fetched is used until:
 *  - the manifest's Ed25519 signature verifies against a public key shipped in
 *    the app, and
 *  - every individual asset matches the size + SHA-256 recorded in that signed
 *    manifest.
 * Manifest paths are strictly validated so a tampered manifest can never direct
 * reads or writes outside the content cache.
 */

const maxManifestBytes = 2 * 1024 * 1024

/** Reject absolute paths, drive letters, NUL, and any `..`/empty segment. */
export function isUnsafeContentPath(path: string): boolean {
  if (!path || path.startsWith('/') || path.startsWith('\\') || path.includes('\0') || /^[a-zA-Z]:/.test(path)) return true
  return path.split(/[\\/]/).some((seg) => seg === '' || seg === '..' || seg === '.')
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

/** True when `bytes` matches the recorded size and SHA-256 exactly. */
export function assetMatches(bytes: Uint8Array, digest: LearnAssetDigest): boolean {
  return Number.isSafeInteger(digest.bytes) && bytes.byteLength === digest.bytes
    && /^[a-f0-9]{64}$/.test(digest.sha256) && sha256Hex(bytes) === digest.sha256
}

/** Parse a base64 SPKI Ed25519 public key shipped with the app. */
export function parseContentPublicKey(spkiBase64: string): KeyObject {
  return createPublicKey({ key: Buffer.from(spkiBase64, 'base64'), format: 'der', type: 'spki' })
}

function base64urlToBuffer(value: string): Buffer {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('Malformed content signature.')
  return Buffer.from(value.replace(/-/g, '+').replace(/_/g, '/'), 'base64')
}

function validManifestShape(value: unknown, keyId: string): value is LearnManifest {
  if (!value || typeof value !== 'object') return false
  const m = value as Record<string, unknown>
  if (m.schemaVersion !== 1 || typeof m.contentVersion !== 'string' || m.keyId !== keyId) return false
  if (!m.catalog || typeof m.catalog !== 'object' || !Array.isArray((m.catalog as { courses?: unknown }).courses)) return false
  if (!m.files || typeof m.files !== 'object') return false
  for (const [path, digest] of Object.entries(m.files as Record<string, unknown>)) {
    if (isUnsafeContentPath(path)) return false
    const d = digest as Record<string, unknown>
    if (!d || typeof d.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(d.sha256)
      || !Number.isSafeInteger(d.bytes) || (d.bytes as number) < 0) return false
  }
  return true
}

/**
 * Verify the signed manifest envelope. Returns the parsed manifest only when the
 * signature is valid for the exact canonical bytes and the shape is sound;
 * throws otherwise. The signature covers the UTF-8 bytes of `signed.manifest`.
 */
export function verifySignedManifest(signed: SignedLearnManifest, publicKey: KeyObject): LearnManifest {
  if (!signed || typeof signed.manifest !== 'string' || typeof signed.signature !== 'string' || typeof signed.keyId !== 'string') {
    throw new Error('Malformed signed content manifest.')
  }
  if (Buffer.byteLength(signed.manifest, 'utf8') > maxManifestBytes) throw new Error('Content manifest exceeds the size limit.')
  const signature = base64urlToBuffer(signed.signature)
  const data = Buffer.from(signed.manifest, 'utf8')
  // Ed25519: algorithm argument is null.
  if (!verifySignature(null, data, publicKey, signature)) throw new Error('Content manifest signature did not verify.')
  const parsed = JSON.parse(signed.manifest) as unknown
  if (!validManifestShape(parsed, signed.keyId)) throw new Error('Content manifest failed validation.')
  return parsed
}
