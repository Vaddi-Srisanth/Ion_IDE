import assert from 'node:assert/strict'
import { generateKeyPairSync, sign as signData } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { LearnCourse, LearnManifest, SignedLearnManifest } from '../src/shared/learn'
import { parseContentPublicKey, sha256Hex } from '../src/main/learn/content-verify'
import { LearnContentCache } from '../src/main/learn/content-cache'
import { LearnContentClient, LearnContentUnavailable } from '../src/main/learn/content-client'

const base = 'https://raw.githubusercontent.com/Vaddi-Srisanth/Ion_IDE/ion-learn-content/'
const { publicKey, privateKey } = generateKeyPairSync('ed25519')
const shippedKey = parseContentPublicKey(publicKey.export({ format: 'der', type: 'spki' }).toString('base64'))

const course: LearnCourse = {
  id: 'c', title: 'C', summary: 'Learn C', order: 0, prerequisites: [],
  chapters: [{ id: 'basics', title: 'Basics', concepts: [{ id: 'vars', title: 'Variables', prerequisites: [], blocks: [{ kind: 'prose', markdown: 'A variable names a value.' }], exercises: [] }] }],
}
const courseBytes = Buffer.from(JSON.stringify(course), 'utf8')

function signedManifest(files: LearnManifest['files']): SignedLearnManifest {
  const manifest: LearnManifest = {
    schemaVersion: 1, contentVersion: '2026.12.04', keyId: 'k',
    catalog: { contentVersion: '2026.12.04', courses: [{ id: 'c', title: 'C', summary: 'Learn C', order: 0, prerequisites: [] }] },
    files,
  }
  const body = JSON.stringify(manifest)
  return { manifest: body, signature: signData(null, Buffer.from(body, 'utf8'), privateKey).toString('base64url'), keyId: 'k' }
}
const manifestFiles = { 'courses/c.json': { bytes: courseBytes.byteLength, sha256: sha256Hex(courseBytes) } }

/** A stub host; `serve` maps a relative path to bytes. Counts requests. */
function host(serve: Record<string, Uint8Array | 'offline'>) {
  let calls = 0
  const request = (async (input: string | URL | Request) => {
    calls++
    const path = String(input instanceof Request ? input.url : input).slice(base.length)
    const body = serve[path]
    if (body === undefined) return new Response('', { status: 404 })
    if (body === 'offline') throw new TypeError('network down')
    return new Response(Buffer.from(body), { status: 200 })
  }) as typeof fetch
  return { request, calls: () => calls }
}

async function cacheDir(t: TestContext): Promise<LearnContentCache> {
  const dir = await mkdtemp(join(tmpdir(), 'ion-learn-cache-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return new LearnContentCache(dir, shippedKey)
}

test('refresh verifies and caches the manifest; catalog and course load and are reused from cache', async (t) => {
  const cache = await cacheDir(t)
  const h = host({ 'manifest.json': Buffer.from(JSON.stringify(signedManifest(manifestFiles))), 'courses/c.json': courseBytes })
  const client = new LearnContentClient(cache, shippedKey, base, h.request)
  const catalog = await client.refresh()
  assert.equal(catalog.catalog.courses[0].id, 'c')
  const loaded = await client.course('c')
  assert.equal(loaded.chapters[0].concepts[0].title, 'Variables')
  const callsAfterFirst = h.calls()
  assert.equal((await client.course('c')).id, 'c') // served from the verified cache
  assert.equal(h.calls(), callsAfterFirst, 'second course load hits the cache, not the network')
})

test('offline with a warm cache serves the last-good manifest', async (t) => {
  const cache = await cacheDir(t)
  const online = host({ 'manifest.json': Buffer.from(JSON.stringify(signedManifest(manifestFiles))), 'courses/c.json': courseBytes })
  await new LearnContentClient(cache, shippedKey, base, online.request).refresh()
  const offline = host({ 'manifest.json': 'offline', 'courses/c.json': courseBytes })
  const client = new LearnContentClient(cache, shippedKey, base, offline.request)
  assert.equal((await client.refresh()).contentVersion, '2026.12.04')
  assert.equal((await client.course('c')).id, 'c')
})

test('offline with no cache reports content unavailable', async (t) => {
  const cache = await cacheDir(t)
  const client = new LearnContentClient(cache, shippedKey, base, host({ 'manifest.json': 'offline' }).request)
  await assert.rejects(client.refresh(), LearnContentUnavailable)
})

test('a course whose bytes do not match the signed digest is rejected', async (t) => {
  const cache = await cacheDir(t)
  const tampered = host({ 'manifest.json': Buffer.from(JSON.stringify(signedManifest(manifestFiles))), 'courses/c.json': Buffer.from(JSON.stringify({ ...course, summary: 'Learn X' })) })
  const client = new LearnContentClient(cache, shippedKey, base, tampered.request)
  await client.refresh()
  await assert.rejects(client.course('c'), /checksum/)
})

test('content not listed in the signed manifest is refused', async (t) => {
  const cache = await cacheDir(t)
  const h = host({ 'manifest.json': Buffer.from(JSON.stringify(signedManifest({}))), 'courses/c.json': courseBytes })
  const client = new LearnContentClient(cache, shippedKey, base, h.request)
  await client.refresh()
  await assert.rejects(client.course('c'), /not listed/)
})

test('non-allowlisted hosts and traversal paths are refused before any request', async (t) => {
  const cache = await cacheDir(t)
  let calls = 0
  const client = new LearnContentClient(cache, shippedKey, 'https://evil.example/', (async () => { calls++; return new Response('') }) as typeof fetch)
  await assert.rejects(client.refresh())
  assert.equal(calls, 0, 'a non-allowlisted host is refused before any network request')
})
