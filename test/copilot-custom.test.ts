import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { ProviderVault } from '../src/main/projects/provider'
import { prepareCustomContext, requestCustomCompletion, testCustomProvider } from '../src/main/copilot/custom'

const key = 'synthetic-completion-key-not-a-real-credential'
const credentials = {
  available: async () => true,
  encrypt: async (value: string) => Buffer.from('test-only:' + value),
  decrypt: async (value: Buffer) => value.toString().slice('test-only:'.length),
}

async function makeVault(dir: string): Promise<ProviderVault> {
  const vault = new ProviderVault(join(dir, 'provider.json'), credentials)
  await vault.update({ endpoint: 'https://example.invalid/v1', model: 'fixture-model', apiKey: key })
  return vault
}

const doc = { uri: 'file:///work/main.py', languageId: 'python', version: 3, text: 'def add(a, b):\n    return \n' }
const at = { line: 1, character: 11 }
const reply = (content: unknown, init?: ResponseInit) =>
  new Response(JSON.stringify({ choices: [{ message: { content } }] }), init)

test('custom completion returns the insertion, never leaks the key, and uses a hardened request', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ion-custom-'))
  try {
    const vault = await makeVault(dir)
    let seen: { url: string; init: RequestInit } | undefined
    const fetchStub = (async (url: string | URL | Request, init?: RequestInit) => {
      seen = { url: String(url), init: init! }; return reply('a + b')
    }) as typeof fetch
    const result = await requestCustomCompletion(vault, doc, at, new AbortController().signal, fetchStub)
    assert.equal(result.length, 1)
    assert.equal(result[0].text, 'a + b')
    assert.deepEqual(result[0].range, { start: at, end: at })
    assert.equal(result[0].version, 3)
    assert.equal(seen!.url, 'https://example.invalid/v1/chat/completions')
    assert.equal(seen!.init.redirect, 'error')
    const body = JSON.parse(String(seen!.init.body))
    assert.equal(body.model, 'fixture-model')
    assert.equal(body.store, false)
    assert.equal(String(seen!.init.body).includes(key), false)
    assert.match(String((seen!.init.headers as Record<string, string>).authorization), /^Bearer /)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('custom completion strips Markdown code fences', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ion-custom-'))
  try {
    const vault = await makeVault(dir)
    const fetchStub = (async () => reply('```python\nreturn a + b\n```')) as typeof fetch
    const result = await requestCustomCompletion(vault, doc, at, new AbortController().signal, fetchStub)
    assert.equal(result[0].text, 'return a + b')
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('custom completion refuses output that echoes the configured key', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ion-custom-'))
  try {
    const vault = await makeVault(dir)
    const fetchStub = (async () => reply('leaked ' + key)) as typeof fetch
    await assert.rejects(requestCustomCompletion(vault, doc, at, new AbortController().signal, fetchStub), /echoed/)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('multi-file context excludes secret-looking files and redacts secret lines', () => {
  const prepared = prepareCustomContext([
    { uri: 'file:///work/util.py', languageId: 'python', text: 'def helper():\n    return 1\n' },
    { uri: 'file:///work/.env', languageId: 'text', text: 'API_KEY=abcd1234' },
    { uri: 'file:///work/config.py', languageId: 'python', text: 'password = "hunter2"\nx = 1\n' },
  ], 'file:///work/main.py')
  assert.equal(prepared.length, 2)
  assert.equal(prepared.some(file => file.path.includes('.env')), false)
  const config = prepared.find(file => file.path.includes('config.py'))!
  assert.equal(config.text.includes('hunter2'), false)
  assert.equal(config.text.includes('x = 1'), true)
  const [unicode] = prepareCustomContext([
    { uri: 'file:///work/unicode.py', languageId: 'python', text: 'x' + '🌱'.repeat(1300) },
  ], doc.uri)
  assert.equal(Buffer.byteLength(unicode.text), 4093)
  assert.ok(!unicode.text.includes('\uFFFD'))
})

test('multi-file context reaches the request body only when supplied', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ion-custom-'))
  try {
    const vault = await makeVault(dir)
    let body = ''
    const fetchStub = (async (_url: string | URL | Request, init?: RequestInit) => { body = String(init!.body); return reply('ok') }) as typeof fetch
    await requestCustomCompletion(vault, doc, at, new AbortController().signal, fetchStub,
      [{ uri: 'file:///work/util.py', languageId: 'python', text: 'def helper():\n    return 1\n' }])
    assert.equal(body.includes('util.py'), true)
    assert.equal(body.includes('def helper'), true)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('provider connection test reports success and readable auth failures', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ion-custom-'))
  try {
    const vault = await makeVault(dir)
    const ok = (async () => reply('ready')) as typeof fetch
    assert.deepEqual(await testCustomProvider(vault, new AbortController().signal, ok), { ok: true, model: 'fixture-model' })
    const unrelated = (async () => new Response('{}', { status: 200 })) as typeof fetch
    await assert.rejects(testCustomProvider(vault, new AbortController().signal, unrelated), /valid chat completion/)
    const unauthorized = (async () => new Response('', { status: 401 })) as typeof fetch
    await assert.rejects(testCustomProvider(vault, new AbortController().signal, unauthorized), /rejected the API key/)
    const missing = (async () => new Response('', { status: 404 })) as typeof fetch
    await assert.rejects(testCustomProvider(vault, new AbortController().signal, missing), /endpoint or model/)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('changing the configured provider invalidates an approved completion before it can send', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'ion-custom-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const vault = await makeVault(dir)
  const { fingerprint } = await vault.reviewedIdentity()
  await vault.update({ endpoint: 'https://other.invalid/v1', model: 'fixture-model', apiKey: key })
  let sent = 0
  const fetchStub = (async () => { sent++; return reply('ok') }) as typeof fetch
  await assert.rejects(requestCustomCompletion(vault, doc, at, new AbortController().signal, fetchStub, [], fingerprint), /provider changed/i)
  assert.equal(sent, 0)
})

test('provider completion discards a response that arrives after cancellation', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'ion-custom-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const vault = await makeVault(dir)
  const controller = new AbortController()
  const fetchStub = (async () => { controller.abort(); return reply('old') }) as typeof fetch
  assert.deepEqual(await requestCustomCompletion(vault, doc, at, controller.signal, fetchStub), [])
})
