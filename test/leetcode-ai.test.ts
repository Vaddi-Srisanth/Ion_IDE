import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { ProviderVault } from '../src/main/projects/provider'
import { requestLeetcodeHelp } from '../src/main/practice/leetcode-ai'

const key = 'synthetic-leetcode-ai-key-not-a-real-credential'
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
const reply = (content: string) => new Response(JSON.stringify({ choices: [{ message: { content } }] }))
const input = { title: 'Two Sum', statement: '<p>Given an array, return indices…</p>', code: 'def f():\n    pass', language: 'python3' }

test('AI help strips statement HTML, sends a bounded request, and returns the hint', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ion-lc-ai-'))
  try {
    const vault = await makeVault(dir)
    let body = ''
    const fetchStub = (async (_url: string | URL | Request, init?: RequestInit) => { body = String(init!.body); return reply('Think about a hash map.') }) as typeof fetch
    const text = await requestLeetcodeHelp(vault, 'hint', input, new AbortController().signal, fetchStub)
    assert.equal(text, 'Think about a hash map.')
    assert.equal(body.includes('<p>'), false)
    assert.equal(body.includes('Given an array'), true)
    assert.equal(body.includes(key), false)
    const parsed = JSON.parse(body)
    assert.equal(parsed.store, false)
    assert.equal(parsed.model, 'fixture-model')
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('AI help requires a configured provider and rejects echoed keys / unknown kinds', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ion-lc-ai-'))
  try {
    const empty = new ProviderVault(join(dir, 'empty.json'), credentials)
    await assert.rejects(requestLeetcodeHelp(empty, 'hint', input, new AbortController().signal, (async () => reply('x')) as typeof fetch), /Configure an AI provider/)
    const vault = await makeVault(dir)
    await assert.rejects(requestLeetcodeHelp(vault, 'bogus' as never, input, new AbortController().signal, (async () => reply('x')) as typeof fetch), /Unknown AI help type/)
    await assert.rejects(requestLeetcodeHelp(vault, 'explain', input, new AbortController().signal, (async () => reply('your key is ' + key)) as typeof fetch), /echoed/)
  } finally { await rm(dir, { recursive: true, force: true }) }
})
