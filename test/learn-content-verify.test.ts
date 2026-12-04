import assert from 'node:assert/strict'
import { generateKeyPairSync, sign as signData } from 'node:crypto'
import { test } from 'node:test'
import type { LearnManifest, SignedLearnManifest } from '../src/shared/learn'
import { assetMatches, isUnsafeContentPath, parseContentPublicKey, sha256Hex, verifySignedManifest } from '../src/main/learn/content-verify'

const keyId = 'ion-learn-2026'
const { publicKey, privateKey } = generateKeyPairSync('ed25519')
const publicSpki = publicKey.export({ format: 'der', type: 'spki' }).toString('base64')
const shippedKey = parseContentPublicKey(publicSpki)

function manifest(overrides: Partial<LearnManifest> = {}): LearnManifest {
  return {
    schemaVersion: 1, contentVersion: '2026.12.04', keyId,
    catalog: { contentVersion: '2026.12.04', courses: [{ id: 'c', title: 'C', summary: 'Learn C', order: 0, prerequisites: [] }] },
    files: { 'courses/c.json': { bytes: 12, sha256: sha256Hex(Buffer.from('hello world!')) } },
    ...overrides,
  }
}
function sign(m: LearnManifest, key = privateKey, kid = keyId): SignedLearnManifest {
  const body = JSON.stringify(m)
  const signature = signData(null, Buffer.from(body, 'utf8'), key).toString('base64url')
  return { manifest: body, signature, keyId: kid }
}

test('a correctly signed, well-formed manifest verifies', () => {
  const result = verifySignedManifest(sign(manifest()), shippedKey)
  assert.equal(result.keyId, keyId)
  assert.equal(result.catalog.courses[0].id, 'c')
})

test('a tampered manifest body fails signature verification', () => {
  const signed = sign(manifest())
  const altered = { ...signed, manifest: signed.manifest.replace('Learn C', 'Learn evil') }
  assert.throws(() => verifySignedManifest(altered, shippedKey), /did not verify/)
})

test('a signature from a different key is rejected', () => {
  const other = generateKeyPairSync('ed25519').privateKey
  assert.throws(() => verifySignedManifest(sign(manifest(), other), shippedKey), /did not verify/)
})

test('a signed manifest with an unsafe file path is rejected', () => {
  for (const bad of ['../escape.json', '/abs.json', 'a/../b.json', 'C:\\x.json', 'x\0y.json', './rel.json', '']) {
    const m = manifest({ files: { [bad]: { bytes: 1, sha256: 'a'.repeat(64) } } })
    assert.throws(() => verifySignedManifest(sign(m), shippedKey), /validation|signature/)
    assert.equal(isUnsafeContentPath(bad), true, bad)
  }
})

test('manifests with a bad digest, wrong schema, or mismatched keyId are rejected', () => {
  assert.throws(() => verifySignedManifest(sign(manifest({ files: { 'a.json': { bytes: 1, sha256: 'nothex' } } })), shippedKey), /validation/)
  assert.throws(() => verifySignedManifest(sign(manifest({ schemaVersion: 2 as unknown as 1 })), shippedKey), /validation/)
  const mismatched = sign(manifest()); mismatched.keyId = 'other-key'
  assert.throws(() => verifySignedManifest(mismatched, shippedKey), /did not verify|validation/)
})

test('malformed envelopes and signatures are rejected without throwing raw parse errors', () => {
  assert.throws(() => verifySignedManifest({ manifest: '{}', signature: 'not base64url!!', keyId } as SignedLearnManifest, shippedKey), /signature|Malformed/)
  assert.throws(() => verifySignedManifest({} as SignedLearnManifest, shippedKey), /Malformed/)
})

test('assetMatches enforces exact size and SHA-256', () => {
  const bytes = Buffer.from('lesson body')
  const digest = { bytes: bytes.byteLength, sha256: sha256Hex(bytes) }
  assert.equal(assetMatches(bytes, digest), true)
  assert.equal(assetMatches(Buffer.from('lesson Body'), digest), false) // content differs
  assert.equal(assetMatches(bytes, { ...digest, bytes: 999 }), false)     // size differs
  assert.equal(assetMatches(bytes, { ...digest, sha256: 'z'.repeat(64) }), false)
})
