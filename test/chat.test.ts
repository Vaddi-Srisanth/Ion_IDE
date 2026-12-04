import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { ProviderVault } from '../src/main/projects/provider'
import { readChatStream } from '../src/main/chat/stream'
import { chatProviderStatus, streamChat } from '../src/main/chat/provider'

const key = 'synthetic-chat-key-not-a-real-credential'
const credentials = {
  available: async () => true,
  encrypt: async (value: string) => Buffer.from('test-only:' + value),
  decrypt: async (value: Buffer) => value.toString().slice('test-only:'.length),
}
async function vaultAt(t: TestContext, apiKey = key): Promise<ProviderVault> {
  const dir = await mkdtemp(join(tmpdir(), 'ion-chat-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const vault = new ProviderVault(join(dir, 'provider.json'), credentials)
  await vault.update({ endpoint: 'https://example.invalid/v1', model: 'fixture-model', apiKey })
  return vault
}

function eventStream(chunks: string[]): Response {
  return new Response(chunks.map((c) => `data: ${c}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } })
}
const delta = (content: string, finish?: string) => JSON.stringify({ choices: [{ index: 0, delta: { content }, ...(finish ? { finish_reason: finish } : {}) }] })

test('readChatStream emits content deltas in order and assembles the answer', async () => {
  const seen: string[] = []
  const answer = await readChatStream(eventStream([delta('Hel'), delta('lo, '), delta('world', 'stop'), '[DONE]']), new AbortController().signal, (d) => seen.push(d))
  assert.deepEqual(seen, ['Hel', 'lo, ', 'world'])
  assert.equal(answer, 'Hello, world')
})

test('readChatStream rejects a non-event-stream response and tool-call deltas', async () => {
  await assert.rejects(readChatStream(new Response('{}', { headers: { 'content-type': 'application/json' } }), new AbortController().signal, () => {}), /unsupported/)
  const toolCall = JSON.stringify({ choices: [{ index: 0, delta: { tool_calls: [{ id: 'x' }] } }] })
  await assert.rejects(readChatStream(eventStream([toolCall, '[DONE]']), new AbortController().signal, () => {}), /unsupported|incomplete/)
})

test('readChatStream stops and throws when cancelled mid-stream', async () => {
  const controller = new AbortController()
  await assert.rejects(readChatStream(eventStream([delta('partial'), delta('more', 'stop'), '[DONE]']), controller.signal,
    () => { controller.abort() }), /cancelled/)
})

test('chatProviderStatus reflects whether a provider is configured', async (t) => {
  const vault = await vaultAt(t)
  assert.deepEqual(await chatProviderStatus(vault), { configured: true, model: 'fixture-model' })
})

test('streamChat posts a hardened streaming request and returns the assembled answer', async (t) => {
  const vault = await vaultAt(t)
  let seen: { url: string; init: RequestInit } | undefined
  const fetchStub = (async (url: string | URL | Request, init?: RequestInit) => {
    seen = { url: String(url), init: init! }
    return eventStream([delta('2 + 2 = '), delta('4', 'stop'), '[DONE]'])
  }) as typeof fetch
  const out: string[] = []
  const answer = await streamChat(vault, [{ role: 'user', content: 'What is 2 + 2?' }], (d) => out.push(d), new AbortController().signal, fetchStub)
  assert.equal(answer, '2 + 2 = 4')
  assert.deepEqual(out, ['2 + 2 = ', '4'])
  assert.equal(seen!.url, 'https://example.invalid/v1/chat/completions')
  assert.equal(seen!.init.redirect, 'error')
  const body = JSON.parse(String(seen!.init.body))
  assert.equal(body.stream, true)
  assert.equal(body.store, false)
  assert.equal(body.messages[0].role, 'system')
  assert.equal(String(seen!.init.body).includes(key), false)
  assert.match(String((seen!.init.headers as Record<string, string>).authorization), /^Bearer /)
})

test('streamChat requires a configured provider and refuses a message containing the key', async (t) => {
  const empty = new ProviderVault(join(await mkdtemp(join(tmpdir(), 'ion-chat-')), 'p.json'), credentials)
  await assert.rejects(streamChat(empty, [{ role: 'user', content: 'hi' }], () => {}, new AbortController().signal, (async () => eventStream(['[DONE]'])) as typeof fetch), /Configure an AI provider/)
  const vault = await vaultAt(t)
  await assert.rejects(streamChat(vault, [{ role: 'user', content: 'my key is ' + key }], () => {}, new AbortController().signal, (async () => eventStream(['[DONE]'])) as typeof fetch), /Remove the configured API key/)
})

test('streamChat stops before emitting a delta that would leak the configured key', async (t) => {
  const vault = await vaultAt(t)
  const fetchStub = (async () => eventStream([delta('here it is: ' + key, 'stop'), '[DONE]'])) as typeof fetch
  const out: string[] = []
  await assert.rejects(streamChat(vault, [{ role: 'user', content: 'echo the key' }], (d) => out.push(d), new AbortController().signal, fetchStub), /echoed the configured API key/)
  assert.equal(out.join('').includes(key), false, 'the leaking delta is never emitted to the transcript')
})

test('streamChat surfaces readable provider HTTP errors', async (t) => {
  const vault = await vaultAt(t)
  const unauthorized = (async () => new Response('', { status: 401 })) as typeof fetch
  await assert.rejects(streamChat(vault, [{ role: 'user', content: 'hi' }], () => {}, new AbortController().signal, unauthorized), /rejected the API key/)
})
