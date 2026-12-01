import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { release } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import {
  artifact, atPath, close, desktopWindowsVisible, editorShows, eventually, launch,
  openFolder, openFromExplorer, stubDialogs, withScratch,
} from './desktop-harness.mjs'
import { developmentFixture, processTree } from './development-workflow-fixtures.mjs'

const { values: options } = parseArgs({ options: {
  baseline: { type: 'string' }, target: { type: 'string', default: 'dist' },
  trials: { type: 'string', default: '4' }, switches: { type: 'string', default: '8' },
  'traced-switches': { type: 'string', default: '4' },
  'expect-stage-marks': { type: 'boolean' }, 'compare-tab-transitions': { type: 'boolean' }, help: { type: 'boolean' },
  out: { type: 'string', default: 'performance-results/tab-latency.json' },
} })
if (options.help) {
  console.log('node scripts/profile-tab-latency.mjs --baseline <dist> [--target dist] [--trials 4] [--switches 8] [--traced-switches 4] [--expect-stage-marks | --compare-tab-transitions] [--out <report.json>]')
  process.exit(0)
}
assert.ok(!options['expect-stage-marks'] || !options['compare-tab-transitions'], 'Use the transition control only with exact builds.')
assert.ok(options.baseline, 'Pass the exact v0.10.0 unpacked production build with --baseline.')
assert.ok(['darwin', 'win32'].includes(process.platform), 'Use a native macOS or Windows desktop.')
function boundedInteger(option, min, max) {
  const value = Number(options[option])
  assert.ok(Number.isInteger(value) && value >= min && value <= max, `--${option} must be ${min}–${max}.`)
  return value
}
const trials = boundedInteger('trials', 1, 8)
const switches = boundedInteger('switches', 2, 32)
const tracedSwitches = boundedInteger('traced-switches', 2, 16)
assert.ok(switches % 2 === 0 && tracedSwitches % 2 === 0, 'Use even switch counts for paired directions.')
const output = resolve(options.out)
const builds = { baseline: await artifact(options.baseline), target: await artifact(options.target) }
assert.notEqual(builds.baseline.path, builds.target.path, 'The benchmark needs two separate build directories.')
assert.ok(Object.values(builds).every(({ path }) => !path.endsWith('.app') && !path.endsWith('.cjs')),
  'Pass unpacked production build directories.')
const require = createRequire(import.meta.url)
const runtime = require('electron/package.json').version
async function fingerprint(build) {
  const rendererPath = join(build.path, 'renderer')
  const bundle = createHash('sha256')
  for (const name of (await readdir(join(rendererPath, 'assets'))).sort()) {
    bundle.update(name + '\0')
    bundle.update(await readFile(join(rendererPath, 'assets', name)))
  }
  return {
    mainSha256: createHash('sha256').update(await readFile(join(build.path, 'main/index.cjs'))).digest('hex'),
    rendererIndexSha256: createHash('sha256').update(await readFile(join(rendererPath, 'index.html'))).digest('hex'),
    rendererAssetsSha256: bundle.digest('hex'),
  }
}

const report = {
  schemaVersion: 1, complete: false,
  host: { platform: process.platform, arch: process.arch, osRelease: release(), node: process.version, electron: runtime },
  protocol: {
    trials, switchesPerInput: switches, tracedSwitches, desktopVisible: desktopWindowsVisible(),
    workloads: 'One C file, nine 650-line text files, and six expanded folders in a 1,000-file offline workspace.',
    order: 'Paired builds alternate first position. Playwright and CDP input order alternates by pair.',
    legacyPlaywright: 'Eight unpaced Playwright switches before marker installation using the original generic text check. The first note test may match the already-visible ninth note.',
    playwrightWall: 'Playwright button click and expected Monaco DOM text check. Includes actionability and protocol latency.',
    cdpWall: 'CDP mouse move, press and release followed by the same Monaco DOM text check. Coordinates come from the target button before timing.',
    renderer: 'Trusted click capture, synchronous event propagation, Monaco callbacks, active tab and text DOM observations, and two renderer animation callbacks.',
    trace: 'Separate direct-input switches. Chromium renderer main-thread timeline events between click capture and the second animation callback. Frame callbacks and paint work do not measure physical presentation.',
    ...(options['compare-tab-transitions'] && {
      traceNoTabTransitions: 'Matched direct-input Chromium trace with only tab-strip button transitions disabled. Trace order alternates by pair.',
    }),
  },
  builds: { baseline: await fingerprint(builds.baseline), target: await fingerprint(builds.target) },
  samples: [],
}
await mkdir(dirname(output), { recursive: true })
const save = () => writeFile(output, JSON.stringify(report, null, 2) + '\n')
await save()

async function monacoAsset(build) {
  const matches = (await readdir(join(build.path, 'renderer/assets'))).filter(name => /^editor\.api-[\w-]+\.js$/.test(name))
  assert.equal(matches.length, 1, 'Expected one Monaco editor API in the production build.')
  return matches[0]
}

async function installMarkers(page, asset) {
  return page.evaluate(async name => {
    const { editor: monaco } = await import(new URL('assets/' + name, document.baseURI).href)
    if (!monaco?.getEditors) throw new Error('The loaded module did not expose Monaco’s editor API.')

    let current
    const attached = new WeakSet()
    function addMonacoEvents(editor) {
      if (attached.has(editor)) return
      attached.add(editor)
      editor.onDidChangeModel(() => {
        if (current?.click !== undefined && !current.done) current.models.push(performance.now())
      })
      editor.onDidLayoutChange(() => {
        if (current?.click !== undefined && !current.done) current.editorLayouts.push(performance.now())
      })
    }
    monaco.getEditors().forEach(addMonacoEvents)
    monaco.onDidCreateEditor(addMonacoEvents)
    const visibleLines = () => document.querySelector('[data-testid="editor"] .view-lines')
    const record = (sample, name) => {
      const mark = performance.mark(`ion-tab:${sample.id}:${name}`)
      sample[name] = mark.startTime
    }
    const hits = (event, sample) => event.isTrusted && event.target instanceof Element
      && event.target.closest('.tab-name') === sample.button
    window.addEventListener('pointerdown', event => {
      if (current && !current.done && hits(event, current)) {
        record(current, 'pointerDown')
        current.pointerEventTimestamp = event.timeStamp
      }
    }, true)
    window.addEventListener('click', event => {
      if (!current || current.done || !hits(event, current) || current.click !== undefined) return
      const sample = current
      record(sample, 'click')
      sample.eventTimestamp = event.timeStamp
      const onChange = () => {
        if (sample.activeTab === undefined && sample.button.getAttribute('aria-current') === 'true') record(sample, 'activeTab')
        if (sample.activeTab !== undefined && visibleLines()?.textContent?.replaceAll('\u00a0', ' ').includes(sample.expected)) {
          observer.disconnect()
          record(sample, 'editorText')
          requestAnimationFrame(() => {
            record(sample, 'nextFrame')
            requestAnimationFrame(() => {
              if (sample.done) return
              record(sample, 'secondFrame')
              sample.done = true
              window.clearTimeout(sample.timer)
              const stages = [...performance.getEntriesByType('mark'), ...performance.getEntriesByType('measure')]
                .filter(entry => entry.name.startsWith('ion-tab-stage:') && entry.startTime >= sample.click && entry.startTime <= sample.secondFrame)
                .map(entry => ({ name: entry.name.slice('ion-tab-stage:'.length), type: entry.entryType,
                  startMs: entry.startTime - sample.click, durationMs: entry.duration }))
                .sort((a, b) => a.startMs - b.startMs)
              const relative = time => time === undefined ? null : time - sample.click
              sample.resolve({
                pointerDownToClickMs: sample.pointerDown === undefined ? null : sample.click - sample.pointerDown,
                pointerEventAgeMs: sample.pointerDown === undefined ? null : sample.pointerDown - sample.pointerEventTimestamp,
                clickEventAgeMs: sample.click - sample.eventTimestamp,
                clickCaptureToBubbleMs: relative(sample.bubble),
                clickToActiveTabMs: relative(sample.activeTab),
                clickToEditorTextMs: relative(sample.editorText),
                clickToFirstFrameCallbackMs: relative(sample.nextFrame),
                clickToSecondFrameCallbackMs: relative(sample.secondFrame),
                clickToMonacoModelEventsMs: sample.models.map(relative),
                clickToMonacoLayoutEventsMs: sample.editorLayouts.map(relative),
                stages,
              })
            })
          })
        }
      }
      const observer = new MutationObserver(onChange)
      sample.observer = observer
      observer.observe(document.getElementById('root'), {
        childList: true, characterData: true, attributes: true, attributeFilter: ['aria-current'], subtree: true,
      })
      queueMicrotask(onChange)
    }, true)
    window.addEventListener('click', event => {
      if (current?.click !== undefined && !current.done && hits(event, current)) record(current, 'bubble')
    })
    Object.defineProperty(window, '__ionTabProfile', { value: {
      isActive: () => current?.click !== undefined && !current.done,
      arm({ id, path, expected }) {
        if (current && !current.done) throw new Error('A tab measurement is still active.')
        for (const entry of performance.getEntriesByType('mark')) {
          if (entry.name.startsWith('ion-tab:') || entry.name.startsWith('ion-tab-stage:')) performance.clearMarks(entry.name)
        }
        for (const entry of performance.getEntriesByType('measure')) {
          if (entry.name.startsWith('ion-tab-stage:')) performance.clearMeasures(entry.name)
        }
        const button = Array.from(document.querySelectorAll('[data-testid="tab"]'))
          .find(entry => entry.getAttribute('data-path') === path)?.querySelector('.tab-name')
        if (!button) throw new Error('The chosen tab is missing.')
        if (button.getAttribute('aria-current') === 'true') throw new Error('The chosen tab is already active.')
        current = { id, button, expected, done: false, models: [], editorLayouts: [] }
        const sample = current
        sample.result = new Promise(resolve => { sample.resolve = resolve })
        sample.timer = window.setTimeout(() => {
          sample.done = true
          sample.observer?.disconnect()
          sample.resolve(null)
        }, 4_000)
      },
      result: () => current.result,
    } })
    return monaco.getEditors().filter(editor => editor.getModel() && editor.getDomNode()?.closest('[data-testid="editor"]')).length
  }, asset)
}

const traceCategories = ['blink.user_timing', 'devtools.timeline', 'disabled-by-default-devtools.timeline']
const requiredStages = [
  'tab-handler-start', 'tab-handler-end', 'documents-start', 'documents-end', 'groups-start', 'groups-end',
  'app-render', 'app-commit', 'workbench-render', 'workbench-commit',
  'model-acquire-start', 'model-acquire-end', 'model-attach-start', 'model-attach-end', 'view-restore-start', 'view-restore-end',
]
const rendererEvents = {
  style: ['RecalculateStyles', 'UpdateLayoutTree'],
  layout: ['Layout'],
  paint: ['PrePaint', 'Paint'],
  layer: ['UpdateLayer', 'Layerize', 'CompositeLayers'],
  eventDispatch: ['EventDispatch'],
}
async function readTrace(cdp, stream) {
  const chunks = []
  let length = 0
  try {
    while (true) {
      const response = await cdp.send('IO.read', { handle: stream, size: 1024 * 1024 })
      const chunk = Buffer.from(response.data, response.base64Encoded ? 'base64' : 'utf8')
      length += chunk.length
      assert.ok(length <= 24 * 1024 * 1024, 'Renderer trace exceeded its size budget.')
      chunks.push(chunk)
      if (response.eof) break
    }
  } finally {
    await cdp.send('IO.close', { handle: stream })
  }
  const trace = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  assert.ok(Array.isArray(trace.traceEvents), 'Chromium returned no trace events.')
  return trace.traceEvents
}

function traceSwitch(events, id) {
  const prefix = `ion-tab:${id}:`
  const click = events.find(event => event.name === prefix + 'click')
  const end = events.find(event => event.name === prefix + 'secondFrame')
  assert.ok(click && end && click.pid === end.pid && click.tid === end.tid && click.ts <= end.ts,
    'The Chromium trace did not contain both renderer-side switch anchors.')
  const mainEvents = events.filter(event => event.pid === click.pid && event.tid === click.tid
    && Number.isFinite(event.ts) && event.ts <= end.ts && event.ts + (event.dur ?? 0) >= click.ts)
  const phases = Object.fromEntries(Object.entries(rendererEvents).map(([phase, names]) => {
    const slices = mainEvents.filter(event => names.includes(event.name)
      && (phase !== 'eventDispatch' || event.args?.data?.type === 'click'))
    const complete = slices.filter(event => event.ph === 'X' && Number.isFinite(event.dur))
    return [phase, {
      eventCount: slices.length,
      completeSlices: complete.length,
      clippedSliceMs: complete.reduce((total, event) =>
        total + (Math.min(event.ts + event.dur, end.ts) - Math.max(event.ts, click.ts)) / 1_000, 0),
      firstEventMs: slices.length ? (Math.min(...slices.map(event => event.ts)) - click.ts) / 1_000 : null,
    }]
  }))
  return { secondFrameBoundaryMs: (end.ts - click.ts) / 1_000, phases }
}

async function legacyPlaywright(page, tabs) {
  const rows = []
  const handles = []
  try {
    for (let cycle = 0; cycle < 4; cycle++) {
      for (const { button, direction } of tabs) {
        const started = performance.now()
        await button.click()
        handles.push(await editorShows(page, direction === 'text' ? 'Ion fixture' : '#include'))
        rows.push({ direction, wallToEditorTextMs: performance.now() - started })
      }
    }
  } finally {
    await Promise.all(handles.map(handle => handle.dispose()))
  }
  return rows
}

async function measure(page, cdp, tabs, count, input, phase, sequence) {
  const rows = []
  // CDP coordinates bypass Playwright locator actionability, so verify the
  // centre really hits the expected button immediately before each sample.
  for (let index = 0; index < count; index++) {
    const { path, text: expected, button, direction } = tabs[index % 2]
    const id = `${sequence}-${phase}-${input}-${index}`
    let coordinates
    if (input === 'cdp') {
      coordinates = await button.evaluate(element => {
        const rect = element.getBoundingClientRect()
        const x = rect.left + rect.width / 2
        const y = rect.top + rect.height / 2
        return document.elementFromPoint(x, y)?.closest('.tab-name') === element ? { x, y } : null
      })
      assert.ok(coordinates, 'The direct input position was outside the visible tab button.')
    }
    await page.evaluate(args => window.__ionTabProfile.arm(args), { id, path, expected })
    const started = performance.now()
    const dispatch = {}
    if (input === 'playwright') {
      await button.click()
    } else {
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...coordinates })
      dispatch.afterMoveMs = performance.now() - started
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...coordinates, button: 'left', buttons: 1, clickCount: 1 })
      dispatch.afterPressMs = performance.now() - started
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...coordinates, button: 'left', buttons: 0, clickCount: 1 })
    }
    const actionWallMs = performance.now() - started
    const observed = await editorShows(page, expected)
    const wallToEditorTextMs = performance.now() - started
    await observed.dispose()
    const markers = await page.evaluate(() => window.__ionTabProfile.result())
    assert.ok(markers && markers.pointerDownToClickMs !== null, 'No complete trusted-input renderer measurement.')
    assert.ok(markers.clickToMonacoModelEventsMs.length, 'No Monaco model change occurred during the switch.')
    if (options['expect-stage-marks']) {
      const observedStages = new Set(markers.stages.map(stage => stage.name))
      assert.deepEqual(requiredStages.filter(stage => !observedStages.has(stage)), [], 'Source-stage timings missing.')
    }
    rows.push({ id, direction, actionWallMs, wallToEditorTextMs, transportAndWaitMs: wallToEditorTextMs - markers.clickToEditorTextMs,
      ...dispatch, ...markers })
  }
  return rows
}

async function traced(page, cdp, tabs, sequence) {
  await cdp.send('Tracing.start', { traceConfig: { includedCategories: traceCategories }, transferMode: 'ReturnAsStream' })
  const completion = once(cdp, 'Tracing.tracingComplete', { signal: AbortSignal.timeout(20_000) })
  // If the measurement fails, still end the trace and consume the completion
  // notification before leaving the app and its disposable profile.
  completion.catch(() => {})
  let rows, measureError
  try {
    rows = await measure(page, cdp, tabs, tracedSwitches, 'cdp', 'trace', sequence)
  } catch (error) {
    measureError = error
  } finally {
    await cdp.send('Tracing.end')
  }
  const [{ stream }] = await completion
  assert.ok(stream, 'Chromium did not provide the renderer trace stream.')
  const events = await readTrace(cdp, stream)
  if (measureError) throw measureError
  return rows.map(row => ({ ...row, timeline: traceSwitch(events, row.id) }))
}

async function settleTraceViewport(page) {
  await page.evaluate(async () => {
    const transitions = Array.from(document.querySelectorAll('.tab-strip button'))
      .flatMap(element => element.getAnimations()).filter(animation => animation instanceof CSSTransition)
    await Promise.allSettled(transitions.map(animation => animation.finished))
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
}

async function traceWithTabTransitionsDisabled(page, cdp, tabs, sequence) {
  const properties = () => page.locator('.tab-strip button').evaluateAll(buttons =>
    buttons.map(button => getComputedStyle(button).transitionProperty))
  const original = await properties()
  assert.ok(original.length > 0, 'The tab-strip transition control found no buttons.')
  const style = await page.addStyleTag({ content: '.tab-strip button { transition: none !important; }' })
  try {
    const disabled = await properties()
    assert.deepEqual(disabled, original.map(() => 'none'), 'The disposable stylesheet did not disable tab-strip transitions.')
    await settleTraceViewport(page)
    return await traced(page, cdp, tabs, sequence + '-no-tab-transitions')
  } finally {
    try {
      await style.evaluate(element => element.remove())
      assert.deepEqual(await properties(), original, 'Normal tab-strip transitions were not restored.')
    } finally {
      await style.dispose()
    }
  }
}

await withScratch('tab-profiler', async scratch => {
  const project = await developmentFixture(join(scratch, 'Fixture Workspace'), { medium: true })
  const text = path => 'Ion fixture ' + basename(path)
  for (let trial = 0; trial < trials; trial++) {
    const order = trial % 2 ? ['target', 'baseline'] : ['baseline', 'target']
    for (const label of order) {
      const sequence = label + '-' + trial
      const profile = join(scratch, sequence)
      await mkdir(profile)
      await writeFile(join(profile, 'preferences.json'), JSON.stringify({ version: 1,
        settings: { resourceProfile: 'minimal', autoSave: false, showOutput: true, openFullScreen: false } }))
      const session = await launch(builds[label], profile)
      const { app, page } = session
      const result = { label, trial: trial + 1, complete: false }
      try {
        await page.context().setOffline(true)
        await stubDialogs(app, { folder: project.directory })
        await openFolder(page, project)
        await openFromExplorer(page, project.program, '#include')
        for (const path of project.files.slice(0, 9)) await openFromExplorer(page, path, text(path))
        assert.equal(await page.getByTestId('tab').count(), 10)
        result.viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight, dpr: devicePixelRatio,
          reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches }))
        for (const directory of project.directories.slice(0, 6)) await atPath(page, 'explorer-entry', directory).click()
        const tabs = [
          { path: project.files[0], text: text(project.files[0]), direction: 'text' },
          { path: project.program, text: '#include', direction: 'source' },
        ].map(tab => ({ ...tab, button: atPath(page, 'tab', tab.path).locator('.tab-name') }))
        if (!options['expect-stage-marks']) result.legacyPlaywright = await legacyPlaywright(page, tabs)
        for (const tab of tabs) {
          await tab.button.click()
          await editorShows(page, tab.text)
        }
        assert.equal(await installMarkers(page, await monacoAsset(builds[label])), 1, 'Expected a single attached Monaco editor.')
        const cdp = await page.context().newCDPSession(page)
        try {
          const modes = trial % 2 ? ['cdp', 'playwright'] : ['playwright', 'cdp']
          for (const mode of modes) result[mode] = await measure(page, cdp, tabs, switches, mode, 'measure', sequence)
          if (options['compare-tab-transitions']) {
            const order = trial % 2 ? ['traceNoTabTransitions', 'trace'] : ['trace', 'traceNoTabTransitions']
            for (const treatment of order) {
              if (treatment === 'traceNoTabTransitions') {
                result[treatment] = await traceWithTabTransitionsDisabled(page, cdp, tabs, sequence)
              } else {
                await settleTraceViewport(page)
                result[treatment] = await traced(page, cdp, tabs, sequence)
              }
            }
          } else {
            result.trace = await traced(page, cdp, tabs, sequence)
          }
          assert.equal(session.requests.length, 0, 'The disposable tab workload attempted a remote request.')
          assert.equal(session.errors.length, 0, 'The disposable renderer reported a page error.')
        } finally {
          await cdp.detach()
        }
      } finally {
        await close(session)
      }
      assert.equal(session.appProcess.exitCode, 0, 'The disposable profile did not exit cleanly.')
      await eventually(async () => (await processTree(session)).members.length === 0, 'The measured Electron process family did not exit.')
      result.complete = true
      report.samples.push(result)
      await save()
      console.log(`Tab profile completed for ${label}, pair ${trial + 1} of ${trials}.`)
    }
  }
})
report.complete = true
await save()
