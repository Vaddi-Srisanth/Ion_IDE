import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { cpus, release, totalmem } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs, promisify } from 'node:util'
import { median } from './benchmark-resource-metrics.mjs'
import {
  artifact, atPath, close, desktopWindowsVisible, editorShows, eventually, launch, openFolder,
  sleep, stubDialogs, withScratch,
} from './desktop-harness.mjs'
import { developmentFixture, processTree } from './development-workflow-fixtures.mjs'

const { values: options } = parseArgs({ options: {
  baseline: { type: 'string' },
  target: { type: 'string', default: 'dist' },
  trials: { type: 'string', default: '2' },
  cycles: { type: 'string', default: '3' },
  'settle-ms': { type: 'string', default: '1000' },
  'idle-ms': { type: 'string', default: '5000' },
  'native-dump': { type: 'boolean' },
  out: { type: 'string', default: 'performance-results/tab-memory.json' },
  help: { type: 'boolean' },
} })
if (options.help) {
  console.log('node scripts/profile-tab-memory.mjs --baseline <released-dist> [--target dist] [--trials 2] [--cycles 3] [--settle-ms 1000] [--idle-ms 5000] [--native-dump] [--out performance-results/tab-memory.json]')
  process.exit(0)
}

assert.ok(options.baseline, 'Provide a native production baseline build.')
assert.ok(process.platform === 'darwin' || process.platform === 'win32', 'Use a native macOS or Windows host.')
function positiveInteger(name, maximum) {
  const value = Number(options[name])
  assert.ok(Number.isInteger(value) && value > 0 && value <= maximum, `--${name} must be in [1, ${maximum}].`)
  return value
}
const trials = positiveInteger('trials', 8)
const cycles = positiveInteger('cycles', 30)
const settleMs = positiveInteger('settle-ms', 60_000)
const idleMs = positiveInteger('idle-ms', 300_000)
const output = resolve(options.out)
const mib = 1024 ** 2
const toMiB = value => Number.isFinite(value) ? value / mib : null
const sha256 = buffer => createHash('sha256').update(buffer).digest('hex')
const execute = promisify(execFile)
const windows = process.platform === 'win32'
const probeSource = fileURLToPath(new URL('./benchmark-resources-probe.c', import.meta.url))
const memoryCounters = windows ? ['workingSetMiB', 'privateMiB'] : ['rssMiB', 'footprintMiB']
const nativeDumpCategory = 'disabled-by-default-memory-infra'
const workloads = ['natural', 'activeGc', ...(options['native-dump'] ? ['nativeDump'] : [])]
const contentViewport = { width: 960, height: 640 }
const allocatorPrefixes = {
  malloc: 'malloc', partitionAlloc: 'partition_alloc', v8: 'v8', blinkGc: 'blink_gc', compositor: 'cc',
  discardable: 'discardable', gpu: 'gpu', gpuSharedImages: 'gpu/shared_images', gpuShaderCache: 'gpu/shader_cache',
  gpuTransferCache: 'gpu/transfer_cache', ioSurface: 'iosurface', ioAccelerator: 'ioaccelerator',
  fontCaches: 'font_caches', skia: 'skia', skiaGpuResources: 'skia/gpu_resources',
  webResourceCache: 'web_cache', levelDbBlockCache: 'leveldatabase/block_cache',
  parkableImages: 'parkable_images', parkableStrings: 'parkable_strings',
}

async function prepare(path) {
  const build = await artifact(path)
  assert.equal(build.args.length, 1, 'Use an unpackaged native production build so Electron can attach diagnostics.')
  const renderer = join(dirname(build.args[0]), '../renderer')
  const files = (await readdir(join(renderer, 'assets'))).filter(name => /^editor\.api-[-\w]+\.js$/.test(name))
  assert.equal(files.length, 1, 'Expected one Monaco editor API chunk in the production build.')
  const [main, html, monaco] = await Promise.all([
    readFile(build.args[0]), readFile(join(renderer, 'index.html')), readFile(join(renderer, 'assets', files[0])),
  ])
  return { build, monacoAsset: files[0], hashes: { mainSha256: sha256(main), rendererHtmlSha256: sha256(html),
    monacoAssetSha256: sha256(monaco) } }
}

const targets = { baseline: await prepare(options.baseline), candidate: await prepare(options.target) }
assert.notEqual(targets.baseline.build.path, targets.candidate.build.path, 'Provide two separate production builds.')
if (windows) {
  process.env.ION_WINDOWS_PROCESS_TEST_HELPER ??= join(dirname(targets.candidate.build.args[0]), '../native/ion-pty.exe')
}
const report = {
  schemaVersion: 1,
  createdAt: new Date().toISOString(),
  complete: false,
  host: { platform: process.platform, arch: process.arch, osRelease: release(), cpu: cpus()[0]?.model,
    memoryMiB: totalmem() / mib, node: process.version, visibleWindows: desktopWindowsVisible() },
  protocol: {
    trials, cycles, settleMs, idleMs, memoryCounters, contentViewport,
    fixture: 'Fresh Minimal profile on each run. Open the C fixture and nine 650-line text fixtures, with a 1,000-file Git workspace and all optional panels closed. Close tabs and reopen the same ten files.',
    order: 'Alternate the first build in each pair. The natural and diagnostic-GC workloads use separate profiles.',
    native: windows ? 'Owned process tree working set and private commit, as reported by Get-Process.'
      : 'Owned process tree RSS from ps and per-process attributed footprint from proc_pid_rusage.',
    renderer: 'CDP Runtime.getHeapUsage and Memory.getDOMCounters on the main workbench target; excludes separate worker isolates. Monaco count uses getModels from the already-loaded production editor module.',
    gc: 'Force renderer GC after the final natural idle sample. An independent ten-tab run checks GC with all ten open. Native counters include Chromium allocators and GPU/helper processes and do not attribute surviving bytes to particular caches.',
    ...(options['native-dump'] && { nativeAllocatorDump: 'Independent fresh profile; explicit light memory-infra dumps at ten tabs and after closing and settling. Raw trace is read in memory and discarded. Bucket sizes can overlap and cover only Chromium-reported allocators. A missing bucket is not a measured zero.' }),
  },
  builds: Object.fromEntries(Object.entries(targets).map(([name, target]) => [name, target.hashes])),
  runtime: null,
  viewport: null,
  samples: [],
}

function aggregate(members) {
  return Object.fromEntries(memoryCounters.map(key => [key,
    members.every(member => Number.isFinite(member[key])) ? members.reduce((sum, member) => sum + member[key], 0) : null]))
}

async function nativeSnapshot(session, probe) {
  const tree = await processTree(session)
  assert.ok(tree.rootAlive, 'The owned app must be running at memory checkpoints.')
  assert.ok(tree.members.some(({ kind }) => kind === 'renderer'), 'The owned editor renderer must still be running.')
  let footprint
  if (!windows) {
    const { stdout } = await execute(probe, tree.members.map(({ pid }) => String(pid)))
    footprint = new Map(stdout.trim().split('\n').filter(Boolean).map(line => {
      const [pid, footprintBytes] = line.trim().split(/\s+/).map(Number)
      return [pid, toMiB(footprintBytes)]
    }))
  }
  const membersByRole = Map.groupBy(tree.members, member => member.kind)
  const grouped = [...membersByRole].map(([role, members]) => [role, members.map(member => windows ? {
    workingSetMiB: toMiB(member.workingSet), privateMiB: toMiB(member.privateBytes),
  } : { rssMiB: member.rssMiB, footprintMiB: footprint.get(member.pid) ?? null })])
  const roles = Object.fromEntries(grouped.map(([role, members]) => [role, { count: members.length, ...aggregate(members) }]))
  const totals = aggregate(grouped.flatMap(([, members]) => members))
  return { capturedMs: tree.timeMs, processCount: tree.members.length, totals, roles }
}

async function rendererSnapshot(page, cdp, monacoAsset) {
  const ui = await page.evaluate(async asset => {
    const tabs = document.querySelectorAll('[data-testid="tab"]').length
    const editors = document.querySelectorAll('[data-testid="editor"] .monaco-editor').length
    const viewport = { width: innerWidth, height: innerHeight, devicePixelRatio }
    let monaco = null
    if (asset) {
      const { editor } = await import(new URL(`assets/${asset}`, location.href).href)
      const models = editor.getModels()
      const textModels = models.filter(model => model.uri.path.startsWith('/ion/editor/'))
      const activeModel = editor.getEditors().some(widget => widget.getDomNode()?.closest('[data-testid="editor"]') && widget.getModel())
      monaco = { models: models.length, ionTextModels: textModels.length, activeModel,
        ionTextCharacters: textModels.reduce((sum, model) => sum + model.getValueLength(), 0) }
    }
    return { tabs, editors, monaco, viewport }
  }, monacoAsset)
  const [heap, dom] = await Promise.all([cdp.send('Runtime.getHeapUsage'), cdp.send('Memory.getDOMCounters')])
  return { heapUsedMiB: toMiB(heap.usedSize), heapReservedMiB: toMiB(heap.totalSize),
    heapEmbedderUsedMiB: toMiB(heap.embedderHeapUsedSize), heapBackingStorageMiB: toMiB(heap.backingStorageSize), dom, ...ui }
}

async function boundedTrace(cdp, stream) {
  const chunks = []
  let bytes = 0
  try {
    for (;;) {
      const block = await cdp.send('IO.read', { handle: stream, size: 65_536 })
      assert.ok(block.eof || block.data?.length, 'Chromium returned an empty non-final memory trace block.')
      const data = Buffer.from(block.data ?? '', block.base64Encoded ? 'base64' : 'utf8')
      bytes += data.length
      assert.ok(bytes <= 8 * mib, 'Chromium memory trace exceeded its diagnostic byte budget.')
      chunks.push(data)
      if (block.eof) return JSON.parse(Buffer.concat(chunks, bytes).toString()).traceEvents
    }
  } finally {
    await cdp.send('IO.close', { handle: stream })
  }
}

function measureAllocator(allocators, prefix, attribute) {
  const values = new Map()
  for (const [name, dump] of Object.entries(allocators)) {
    if (name !== prefix && !name.startsWith(`${prefix}/`)) continue
    const scalar = dump.attrs?.[attribute]
    if (scalar?.type !== 'scalar' || scalar.units !== 'bytes') continue
    assert.match(scalar.value, /^(?:0x)?[\da-f]+$/i, 'Invalid Chromium byte scalar.')
    const bytes = Number.parseInt(scalar.value, 16)
    assert.ok(Number.isSafeInteger(bytes), 'Chromium byte scalar exceeded safe integer precision.')
    values.set(name, bytes)
  }
  // A reported ancestor already covers its child allocator nodes. Count only
  // the highest measured node in each subtree, independently for each attribute.
  const roots = [...values].filter(([name]) => {
    for (let cut = name.lastIndexOf('/'); cut > prefix.length - 1; cut = name.lastIndexOf('/', cut - 1)) {
      if (values.has(name.slice(0, cut))) return false
    }
    return true
  })
  return roots.length ? { bytes: roots.reduce((total, [, value]) => total + value, 0), nodes: roots.length } : null
}

function summarizeAllocators(events, requestGuid, processes) {
  assert.ok(Array.isArray(events), 'Chromium did not return JSON trace events.')
  const rolesByPid = new Map(processes.map(({ pid, kind }) => [pid, kind]))
  const allocatorGraphs = events.filter(event => event.cat === nativeDumpCategory
    && Object.keys(event.args?.dumps?.allocators ?? {}).some(name => name !== 'global' && !name.startsWith('global/')))
  if (!allocatorGraphs.length) return { status: 'unavailable', reason: 'Chromium exported no allocator graphs.' }
  const processDumps = allocatorGraphs.filter(event => rolesByPid.has(event.pid))
  assert.ok(processDumps.length, 'Exported allocator graphs did not match owned process identities.')
  const guidOf = event => BigInt(event.id ?? event.id2?.global ?? event.id2?.local ?? 0)
  const identified = processDumps.filter(event => guidOf(event) === BigInt(requestGuid))
  // Chromium's legacy JSON exporter may label process memory snapshots as
  // periodic_interval with an ID of zero. An isolated trace with one explicit
  // request and one allocator graph per owned process still identifies the dump.
  assert.ok(identified.length || processDumps.every(event => guidOf(event) === 0n), 'Memory trace dump ID did not match its request.')
  const dumps = identified.length ? identified : processDumps
  assert.equal(new Set(dumps.map(({ pid }) => pid)).size, dumps.length, 'Multiple allocator dumps for an owned process in one capture.')
  assert.ok(dumps.some(({ pid }) => rolesByPid.get(pid) === 'renderer'), 'The owned renderer allocator graph was missing.')
  const byRole = Map.groupBy(dumps, ({ pid }) => rolesByPid.get(pid))
  const roles = Object.fromEntries([...byRole].map(([role, rows]) => {
    const buckets = Object.entries(allocatorPrefixes).flatMap(([bucket, prefix]) => {
      const measurements = rows.map(({ args }) => ({ size: measureAllocator(args.dumps.allocators, prefix, 'size'),
        effective: measureAllocator(args.dumps.allocators, prefix, 'effective_size') }))
      const size = measurements.map(row => row.size).filter(Boolean)
      const effective = measurements.map(row => row.effective).filter(Boolean)
      if (!size.length && !effective.length) return []
      const sum = samples => samples.length ? samples.reduce((total, item) => total + item.bytes, 0) : null
      return [[bucket, { sizeMiB: toMiB(sum(size)), effectiveMiB: toMiB(sum(effective)),
        sizeNodes: size.reduce((total, item) => total + item.nodes, 0),
        reportedProcesses: measurements.filter(row => row.size || row.effective).length }]]
    })
    return [role, { processCount: rows.length, buckets: Object.fromEntries(buckets) }]
  }))
  return { status: 'measured', ownedProcessCount: processes.length, capturedProcessCount: dumps.length, roles }
}

async function allocatorDump(cdp, session) {
  const isUnsupported = error => /(?:wasn't found|method not found|not supported)/i.test(error.message)
  const processes = (await processTree(session)).members
  const unsupported = { status: 'unavailable', reason: 'Chromium does not expose memory-infra tracing on this runtime.' }
  try {
    await cdp.send('Tracing.start', { traceConfig: { includedCategories: [nativeDumpCategory], traceBufferSizeInKb: 8192,
      memoryDumpConfig: { triggers: [] } }, transferMode: 'ReturnAsStream' })
  } catch (error) {
    if (isUnsupported(error)) return unsupported
    throw error
  }
  const completion = once(cdp, 'Tracing.tracingComplete', { signal: AbortSignal.timeout(20_000) })
  completion.catch(() => {})
  let request, failure
  try {
    request = await cdp.send('Tracing.requestMemoryDump', { deterministic: false, levelOfDetail: 'light' })
  } catch (error) {
    failure = error
  } finally {
    await cdp.send('Tracing.end')
  }
  const [{ stream, dataLossOccurred }] = await completion
  assert.ok(stream && !dataLossOccurred, 'Chromium memory trace was missing or lost data.')
  if (failure) {
    await cdp.send('IO.close', { handle: stream })
    if (isUnsupported(failure)) return unsupported
    throw failure
  }
  const events = await boundedTrace(cdp, stream)
  assert.ok(request.success, 'Chromium reported failure collecting the explicit memory dump.')
  return summarizeAllocators(events, request.dumpGuid, processes)
}

async function trial(scratch, project, target, label, trialNumber, workload, probe) {
  const profile = join(scratch, `${label}-${trialNumber}-${workload}`)
  await mkdir(profile)
  await writeFile(join(profile, 'preferences.json'), JSON.stringify({ version: 1,
    settings: { resourceProfile: 'minimal', autoSave: false, showOutput: true, openFullScreen: false } }))
  const session = await launch(target.build, profile)
  const { app, page } = session
  const run = { label, trial: trialNumber, workload, stages: [], cleanup: false }
  report.samples.push(run)
  let cdp
  let editorObserved = false
  const fixtures = [{ path: project.program, marker: 'ION-DESKTOP-RUN-OK' }, ...project.files.slice(0, 9).map(path =>
    ({ path, marker: `Ion fixture ${basename(path)}` }))]

  async function record(stage, tabs, wait = settleMs) {
    await sleep(wait)
    const native = await nativeSnapshot(session, probe)
    const renderer = await rendererSnapshot(page, cdp, editorObserved ? target.monacoAsset : undefined)
    assert.equal(renderer.tabs, tabs, `Unexpected open tab count at ${stage}.`)
    report.viewport ??= renderer.viewport
    assert.deepEqual(renderer.viewport, report.viewport, 'Workloads must use the same window dimensions and scale.')
    if (tabs > 0) {
      assert.equal(renderer.editors, 1, `Expected an active editor at ${stage}.`)
      assert.ok(renderer.monaco?.activeModel && renderer.monaco.ionTextModels > 0,
        `Expected at least one live model in the mounted Monaco editor at ${stage}.`)
    }
    run.stages.push({ stage, settledMs: wait, native, renderer })
  }

  async function open({ path, marker }) {
    await atPath(page, 'explorer-entry', path).click()
    await atPath(page, 'tab', path).waitFor()
    await (await editorShows(page, marker)).dispose()
    editorObserved = true
  }

  async function closeTabs() {
    for (const { path } of fixtures.slice().reverse()) {
      await atPath(page, 'close-tab', path).click()
      await atPath(page, 'tab', path).waitFor({ state: 'detached' })
    }
  }

  try {
    const runtime = await app.evaluate(() => ({ electron: process.versions.electron, chrome: process.versions.chrome,
      node: process.versions.node }))
    report.runtime ??= runtime
    assert.deepEqual(runtime, report.runtime, 'Workloads must use the same Electron runtime.')
    // The host can clamp default native window bounds differently even when
    // both builds start on the same display. Match actual CSS viewport size.
    await app.evaluate(({ BrowserWindow }, { width, height }) => {
      const workbench = BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === 'app://workbench/index.html')
      if (!workbench) throw new Error('The disposable workbench window was unavailable for geometry setup.')
      workbench.setContentSize(width, height)
    }, contentViewport)
    await (await page.waitForFunction(({ width, height }) => innerWidth === width && innerHeight === height, contentViewport)).dispose()
    await page.context().setOffline(true)
    await stubDialogs(app, { folder: project.directory })
    cdp = await page.context().newCDPSession(page)
    if (workload === 'natural') await record('welcome', 0)
    await openFolder(page, project)
    await open(fixtures[0])
    if (workload === 'natural') await record('oneTab', 1)
    for (const file of fixtures.slice(1)) await open(file)
    if (workload === 'nativeDump') {
      await record('nativeDumpTenTabs', 10)
      run.stages.at(-1).chromiumAllocators = await allocatorDump(cdp, session)
      await closeTabs()
      await record('nativeDumpClosedIdle', 0, idleMs)
      run.stages.at(-1).chromiumAllocators = await allocatorDump(cdp, session)
    } else if (workload === 'activeGc') {
      await record('tenTabsBeforeGc', 10)
      await cdp.send('HeapProfiler.collectGarbage')
      await record('tenTabsAfterGc', 10)
    } else {
      await record('tenTabs', 10)
      await closeTabs()
      await record('closed', 0)
      for (let cycle = 1; cycle <= cycles; cycle++) {
        for (const file of fixtures) await open(file)
        await record(`reopened${cycle}`, 10)
        await closeTabs()
        await record(`reclosed${cycle}`, 0)
      }
      await record('finalIdle', 0, idleMs)
      await cdp.send('HeapProfiler.collectGarbage')
      await record('finalIdleAfterGc', 0)
    }
    assert.equal(session.errors.length, 0, 'An uncaught workbench exception occurred in the fixture.')
    assert.equal(session.requests.length, 0, 'The disposable fixture should perform no web requests.')
  } finally {
    await cdp?.detach().catch(() => {})
    await close(session)
    assert.equal(session.appProcess.exitCode, 0, 'Fixture app did not exit normally.')
    assert.equal(session.appProcess.signalCode, null, 'Fixture app exit was interrupted by a signal.')
    await eventually(async () => (await processTree(session)).members.length === 0,
      'The observed app process family did not exit.')
    run.cleanup = true
  }
  console.log(`${label} ${workload} trial ${trialNumber} passed ${run.stages.length} checkpoints and process cleanup`)
}

function summarize(samples) {
  const finiteMedian = values => values.every(Number.isFinite) ? median(values) : null
  const byBuild = Map.groupBy(samples, sample => sample.label)
  return Object.fromEntries([...byBuild].map(([label, runs]) => {
    const stages = Map.groupBy(runs.flatMap(run => run.stages), entry => entry.stage)
    return [label, Object.fromEntries([...stages].map(([stage, rows]) => [stage, {
      samples: rows.length,
      processCount: finiteMedian(rows.map(row => row.native.processCount)),
      ...Object.fromEntries(memoryCounters.map(key => [key, finiteMedian(rows.map(row => row.native.totals[key]))])),
      heapUsedMiB: finiteMedian(rows.map(row => row.renderer.heapUsedMiB)),
      heapReservedMiB: finiteMedian(rows.map(row => row.renderer.heapReservedMiB)),
      heapEmbedderUsedMiB: finiteMedian(rows.map(row => row.renderer.heapEmbedderUsedMiB)),
      heapBackingStorageMiB: finiteMedian(rows.map(row => row.renderer.heapBackingStorageMiB)),
      DOMNodes: finiteMedian(rows.map(row => row.renderer.dom.nodes)),
      ionTextModels: finiteMedian(rows.map(row => row.renderer.monaco?.ionTextModels)),
    }]))]
  }))
}

await mkdir(dirname(output), { recursive: true })
try {
  await withScratch('tab-memory', async scratch => {
    const probe = windows ? null : join(scratch, 'rusage')
    if (probe) await execute('/usr/bin/xcrun', ['clang', '-O2', probeSource, '-o', probe])
    for (let index = 1; index <= trials; index++) {
      const fixture = await developmentFixture(join(scratch, `project ${index}`), { medium: true })
      const order = index % 2 ? ['baseline', 'candidate'] : ['candidate', 'baseline']
      for (const workload of workloads) {
        for (const label of order) await trial(scratch, fixture, targets[label], label, index, workload, probe)
      }
    }
  })
  report.summary = summarize(report.samples)
  report.complete = true
} finally {
  await writeFile(output, JSON.stringify(report, null, 2) + '\n')
}
console.log(output)
