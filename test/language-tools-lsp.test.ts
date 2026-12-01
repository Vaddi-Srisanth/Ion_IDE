import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { getEventListeners } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { LspProcess } from '../src/main/language-tools/lsp-process'

test('LSP process host rejects relative executables', async () => {
  const controller = new AbortController()
  await assert.rejects(() => LspProcess.start({ executable: 'node', args: [], cwd: process.cwd(), env: {}, root: null }, controller.signal),
    /absolute trusted path/)
})
test('LSP process host initializes, requests, and stops its owned process', async (t) => {
  const scratch = await mkdtemp(join(tmpdir(), 'ion-lsp-test-'))
  const trace: string[] = []
  t.after(() => rm(scratch, { recursive: true, force: true }))
  const host = await LspProcess.start({
    executable: process.execPath,
    args: [join(process.cwd(), 'test/fixtures/fake-lsp.cjs')],
    cwd: scratch,
    env: { ...process.env, ION_FAKE_LSP_LOG: join(scratch, 'methods.log') },
    root: scratch,
    trace: stage => { trace.push(stage) },
  }, new AbortController().signal)
  try {
    assert.ok(host.pid)
    assert.deepEqual(await host.request('ion/echo', { ready: true }), { ready: true })
    const cancellation = new AbortController()
    const slow = host.request('ion/slow', {}, 1_000, cancellation.signal).catch(() => null)
    cancellation.abort()
    await new Promise(resolve => setTimeout(resolve, 20))
    await host.stop()
    await slow
    assert.equal(host.isClosed, true)
    assert.deepEqual(trace, [
      'process-spawn-request', 'process-spawned', 'initialize-request', 'initialize-response',
      'initialized-notification', 'workspace-configuration-skipped', 'shutdown-request', 'shutdown-response',
      'exit-notification', 'process-exit', 'cleanup-complete',
    ])
    assert.match(await readFile(join(scratch, 'methods.log'), 'utf8'), /initialized\n.*apply-rejected\n.*ion\/slow\n\$\/cancelRequest\n.*shutdown\nexit\n/s)
  } finally {
    await host.stop()
  }
})
test('aborting startup cannot leave an LSP child alive', async () => {
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(() => LspProcess.start({
    executable: process.execPath,
    args: [join(process.cwd(), 'test/fixtures/fake-lsp.cjs')],
    cwd: process.cwd(),
    env: { ...process.env },
    root: null,
  }, controller.signal), /aborted/i)
})

test('LSP startup uses a separate bounded initialization deadline', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'ion-lsp-deadline-'))
  let host: LspProcess | undefined
  try {
    host = await LspProcess.start({
      executable: process.execPath,
      args: [join(process.cwd(), 'test/fixtures/fake-lsp.cjs')],
      cwd: scratch,
      env: { ...process.env, ION_FAKE_LSP_INITIALIZE_DELAY_MS: '40' },
      root: scratch,
      deadlines: { startupMs: 1_000, initializationMs: 3_000 },
    }, new AbortController().signal)
    assert.deepEqual(await host.request('ion/echo', { ready: true }, 100), { ready: true })
    await host.stop()
    await assert.rejects(() => LspProcess.start({
      executable: process.execPath,
      args: [join(process.cwd(), 'test/fixtures/fake-lsp.cjs')],
      cwd: scratch,
      env: { ...process.env, ION_FAKE_LSP_INITIALIZE_DELAY_MS: '1000' },
      root: scratch,
      deadlines: { startupMs: 1_000, initializationMs: 25 },
    }, new AbortController().signal), /initialization timed out/)
  } finally {
    try { await host?.stop() } finally { await rm(scratch, { recursive: true, force: true }) }
  }
})

test('LSP process host keeps a configured cold semantic deadline bounded and cancellable', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'ion-lsp-request-deadline-'))
  let host: LspProcess | undefined
  try {
    host = await LspProcess.start({
      executable: process.execPath,
      args: [join(process.cwd(), 'test/fixtures/fake-lsp.cjs')],
      cwd: scratch,
      env: { ...process.env, ION_FAKE_LSP_ECHO_DELAY_MS: '50' },
      root: scratch,
      deadlines: { requestMs: 200 },
    }, new AbortController().signal)
    assert.deepEqual(await host.request('ion/echo', { cold: true }), { cold: true })
    await assert.rejects(host.request('ion/echo', { bounded: true }, 10), /request timed out/)
    assert.equal(getEventListeners(host['lifecycle'].signal, 'abort').length, 0,
      'Initialization plus successful and timed-out requests must release their close listeners.')
  } finally {
    try { await host?.stop() } finally { await rm(scratch, { recursive: true, force: true }) }
  }
})

test('LSP process host rejects an oversized response before buffering its body', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'ion-lsp-limit-'))
  const host = await LspProcess.start({ executable: process.execPath,
    args: [join(process.cwd(), 'test/fixtures/fake-lsp.cjs')], cwd: scratch, env: { ...process.env }, root: scratch },
  new AbortController().signal)
  try {
    await assert.rejects(() => host.request('ion/huge', {}))
    assert.equal(host.isClosed, true)
  } finally {
    await host.stop()
    await rm(scratch, { recursive: true, force: true })
  }
})

const partialResponseCheck = 'LSP process host exits after a truncated response'
const partialResponseWorker = '--ion-lsp-partial-response-worker'
test(partialResponseCheck, async () => {
  if (process.argv[2] !== partialResponseWorker) {
    // A worker that leaves a referenced timer behind must fail this check without hanging the suite.
    const { stdout } = await promisify(execFile)(process.execPath, [
      `--test-name-pattern=^${partialResponseCheck}$`, __filename, partialResponseWorker,
    ], { env: { ...process.env, NODE_TEST_CONTEXT: undefined }, timeout: 5_000, windowsHide: true })
    assert.match(stdout, /Truncated response rejected and LSP stopped/)
    return
  }

  const host = await LspProcess.start({ executable: process.execPath,
    args: [join(process.cwd(), 'test/fixtures/fake-lsp.cjs')], cwd: process.cwd(), env: { ...process.env }, root: null },
  new AbortController().signal)
  try {
    await assert.rejects(() => host.request('ion/partial', {}), /closed|disposed/i)
    assert.equal(host.isClosed, true)
  } finally {
    await host.stop()
  }
  process.stdout.write('Truncated response rejected and LSP stopped\n')
})
