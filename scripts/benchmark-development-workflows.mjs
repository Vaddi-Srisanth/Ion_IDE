import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { cpus, release, totalmem } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { parseArgs, promisify } from 'node:util'
import { artifact, atPath, close, editorShows, eventually, launch, openFolder, openFromExplorer, sleep, stubDialogs, withScratch } from './desktop-harness.mjs'
import { developmentFixture, fixtureRunnerProtocol, processTree, testSpec, waitForChildren } from './development-workflow-fixtures.mjs'

const { values } = parseArgs({ options: { target: { type: 'string', default: 'dist' }, baseline: { type: 'string' },
  trials: { type: 'string', default: '3' }, 'soak-seconds': { type: 'string', default: '60' },
  'soak-pause-ms': { type: 'string', default: '750' },
  out: { type: 'string', default: 'performance-results/development-workflows.json' },
  'alternate-order': { type: 'boolean', default: false },
  'allow-unavailable-baseline': { type: 'boolean', default: false } } })
const trials = Number(values.trials)
const soakSeconds = Number(values['soak-seconds'])
const soakPauseMs = Number(values['soak-pause-ms'])
assert.ok(Number.isInteger(trials) && trials >= 1 && trials <= 8)
assert.ok(Number.isInteger(soakSeconds) && soakSeconds >= 0 && soakSeconds <= 14_400)
assert.ok(Number.isInteger(soakPauseMs) && soakPauseMs >= 0 && soakPauseMs <= 60_000)
const win = process.platform === 'win32'
assert.ok(win || process.platform === 'darwin', 'Use a native macOS or Windows desktop for this benchmark.')
const execute = promisify(execFile)
const mb = 1024 ** 2
// Each C case can use the full compile and program limits plus native cleanup.
const cCaseBudgetMs = 15_000 + 5_000 + 4_000
const candidate = await artifact(values.target)
const baseline = values.baseline ? await artifact(values.baseline) : undefined
const output = resolve(values.out)
await mkdir(dirname(output), { recursive: true })
const hash = async (target) => createHash('sha256').update(await readFile(join(target.path, 'main/index.cjs'))).digest('hex')
const report = {
  complete: false,
  time: new Date().toISOString(), host: { platform: process.platform, arch: process.arch, release: release(),
    cpu: cpus()[0]?.model, ramBytes: totalmem() },
  protocol: { trials, soakSeconds, soakPauseMs, idleMs: 1_400, fixture: '1000 files, 10 open tabs, 7,000-line diff, 4 C cases',
    fixtureRunner: fixtureRunnerProtocol, order: values['alternate-order'] ? 'alternating-baseline-first-candidate-first' : 'baseline-first',
    memory: win ? 'summed working set and private bytes, per-process CIM and Get-Process counters' : 'summed RSS and per-process macOS-attributed footprint',
    cpu: 'delta over settled samples as percent of a logical core. CPU in processes that exit between probes is excluded.',
    input: 'keypress to second renderer animation callback. Physical screen presentation is outside the measurement.',
    startupPhaseDiagnostics: process.env.ION_STARTUP_PHASE_DIAGNOSTICS === '1',
    baselineFailurePolicy: values['allow-unavailable-baseline'] ? 'Record an incomplete baseline as unavailable. Every candidate trial must pass.' : 'Fail on an incomplete baseline.' },
  builds: { candidate: await hash(candidate), ...(baseline && { baseline: await hash(baseline) }) },
  samples: { candidate: [], baseline: [] },
}

await writeFile(output, JSON.stringify(report, null, 2) + '\n')
await withScratch('development-bench', async (scratch) => {
  const probe = join(scratch, 'resource-probe')
  if (!win) await execute('/usr/bin/xcrun', ['clang', '-O2', 'scripts/benchmark-resources-probe.c', '-o', probe])
  async function snapshot(session) {
    const tree = await processTree(session)
    if (win) return tree
    const { stdout } = await execute(probe, tree.members.map(({ pid }) => String(pid)))
    const ledger = new Map(stdout.trim().split('\n').map(row => {
      const [pid, bytes, ns] = row.trim().split(/\s+/).map(Number)
      return [pid, { footprintMiB: bytes / mb, cpuSeconds: ns / 1e9 }]
    }))
    const members = tree.members.flatMap(member => ledger.has(member.pid) ? [{ ...member, ...ledger.get(member.pid) }] : [])
    return { timeMs: tree.timeMs, rssMiB: members.reduce((sum, item) => sum + item.rssMiB, 0),
      footprintMiB: members.reduce((sum, item) => sum + item.footprintMiB, 0), members }
  }
  function withCpu(first, last) {
    const prior = new Map(first.members.map(({ pid, cpuSeconds }) => [pid, cpuSeconds]))
    const seconds = last.members.reduce((sum, { pid, cpuSeconds }) => sum + Math.max(0, cpuSeconds - (prior.get(pid) ?? cpuSeconds)), 0)
    return { ...last, cpuPercent: seconds * 100_000 / (last.timeMs - first.timeMs) }
  }
  async function idle(session) {
    const first = await snapshot(session)
    await sleep(report.protocol.idleMs)
    return withCpu(first, await snapshot(session))
  }
  async function closeAndVerify(session) {
    try {
      const beforeClose = await processTree(session)
      assert.equal(beforeClose.rootAlive, true, 'Process probe did not identify the running benchmark app.')
    } finally {
      await close(session)
    }
    assert.equal(session.appProcess.exitCode, 0, 'Benchmark app did not exit normally.')
    assert.equal(session.appProcess.signalCode, null, 'Benchmark app was terminated by a signal.')
    await eventually(async () => (await processTree(session)).members.length === 0, 'The observed app process family did not exit.')
  }
  async function marker(page, action, waitFor) {
    const started = performance.now()
    await action()
    await waitFor()
    return performance.now() - started
  }
  async function responsiveness(page, project) {
    const source = atPath(page, 'tab', project.program).locator('.tab-name')
    const note = atPath(page, 'tab', project.files[0]).locator('.tab-name')
    const line = page.getByTestId('editor').locator('.view-line').first()
    const tabMs = []
    for (let cycle = 0; cycle < 4; cycle++) {
      tabMs.push(await marker(page, () => note.click(), () => editorShows(page, 'Ion fixture')))
      tabMs.push(await marker(page, () => source.click(), () => editorShows(page, '#include')))
    }
    await line.click()
    await page.keyboard.press(win ? 'End' : 'Meta+ArrowRight')
    await page.evaluate(() => {
      window.ionFixtureKey = new Promise(resolveKey => window.addEventListener('keydown', () => {
        const start = performance.now()
        requestAnimationFrame(() => requestAnimationFrame(() => resolveKey(performance.now() - start)))
      }, { once: true, capture: true }))
    })
    await page.keyboard.press('x')
    await page.waitForFunction(() => document.querySelector('[data-testid="editor"] .view-line').textContent.endsWith('x'))
    const typingMs = await page.evaluate(() => window.ionFixtureKey)
    await page.keyboard.press((win ? 'Control' : 'Meta') + '+z')
    await page.waitForFunction(() => !document.querySelector('[data-testid="editor"] .view-line').textContent.endsWith('x'))
    await page.getByTestId('save-file').click()
    await atPath(page, 'tab', project.program).locator('.tab-dirty').waitFor({ state: 'detached' })
    await note.click()
    await line.click()
    await page.keyboard.press(win ? 'Control+Home' : 'Meta+ArrowUp')
    await line.hover()
    const top = await line.innerText()
    const scrollMs = await marker(page, () => page.mouse.wheel(0, 1250), () => page.waitForFunction(initial =>
      document.querySelector('[data-testid="editor"] .view-line')?.innerText !== initial, top))
    await page.keyboard.press(win ? 'Control+Home' : 'Meta+ArrowUp')
    await editorShows(page, 'Ion fixture')
    return { tabMs, typingMs, scrollMs }
  }
  async function sample(target, label, index) {
    const result = { trial: index + 1, complete: false, phase: 'preparing', cleanupVerified: null }
    report.samples[label].push(result)
    await writeFile(output, JSON.stringify(report, null, 2) + '\n')
    let session, primaryError
    try {
    const profile = join(scratch, `${label}-profile-${index}`)
    const project = await developmentFixture(join(scratch, `${label} repo ${index}`), { medium: true })
    await mkdir(profile)
    await writeFile(join(profile, 'preferences.json'), JSON.stringify({ version: 1,
      settings: { resourceProfile: 'minimal', autoSave: false, showOutput: true, openFullScreen: false } }))
    const first = await launch(target, profile)
    const freshMs = first.startupMs
    if (first.startupPhases) result.freshStartupPhases = first.startupPhases
    await closeAndVerify(first)
    session = await launch(target, profile)
    const { app, page } = session
    Object.assign(result, { freshMs, warmMs: session.startupMs,
      ...(session.startupPhases && { startupPhases: session.startupPhases }) })
    const capture = async (key) => { result.phase = key; await sleep(300); result[key] = await idle(session); await writeFile(output, JSON.stringify(report, null, 2) + '\n') }
      await page.context().setOffline(true)
      await stubDialogs(app, { folder: project.directory, allowProjectTests: true, allowRun: true, allowGit: true })
      await capture('welcome')
      await openFolder(page, project)
      result.openSourceMs = await openFromExplorer(page, project.program, 'ION-DESKTOP-RUN-OK')
      await capture('oneFile')
      for (const note of project.files.slice(0, 9)) await openFromExplorer(page, note, 'Ion fixture ' + basename(note))
      assert.equal(await page.getByTestId('tab').count(), 10)
      await capture('tenTabs')
      for (const directory of project.directories.slice(0, 6)) await atPath(page, 'explorer-entry', directory).click()
      await capture('repoClosed')
      result.input = await responsiveness(page, project)
      assert.equal(await page.evaluate(() => performance.getEntriesByType('resource').some(({ name }) => /SourceControl|ProjectTestsDialog/.test(name))), false)
      // The stabilization baseline already has these workflows. Older public
      // builds can still supply the ordinary-editor control without this UI.
      if (await page.getByTestId('toggle-source-control').count()) {
        const gitButton = page.getByTestId('toggle-source-control')
        const panel = page.getByTestId('source-control')
        const gitReady = panel.getByTestId('git-branch')
        result.openGitMs = await marker(page, async () => {
          await gitButton.click()
          await panel.getByTestId('git-trust').click()
        }, () => gitReady.waitFor())
        const diff = page.getByTestId('git-diff')
        const changed = panel.locator('[data-testid="git-open-diff"][data-git-path="large-diff.txt"]')
        await capture('gitOpen')
        const refresh = panel.getByTestId('git-refresh')
        result.gitRefreshMs = await marker(page, () => refresh.click(), () => eventually(() => refresh.isEnabled(), 'Git refresh did not finish.'))
        result.largeDiffMs = await marker(page, () => changed.click(), () => eventually(() =>
          diff.getByRole('button', { name: 'Next Change', exact: true }).isEnabled(), 'The large diff did not resolve changes.'))
        await diff.locator('.monaco-diff-editor').waitFor()
        await capture('largeDiff')
        await diff.getByTestId('git-diff-close').click()
        await gitButton.click()
        await panel.waitFor({ state: 'detached' })
        await capture('gitClosed')
        result.gitCycles = []
        for (let cycle = 0; cycle < 6; cycle++) {
          result.gitCycles.push(await marker(page, () => gitButton.click(), () => gitReady.waitFor()))
          await gitButton.click()
          await panel.waitFor({ state: 'detached' })
        }
        await capture('gitRepeatedClosed')

        const root = project.directory
        const spec = testSpec({ waits: 'waiting.c', waitingOutput: 'done\n' })
        // The resource sample needs the deliberately long-running case, not a
        // race against three preceding compiler invocations. Keep the same four
        // cases and expected aggregate, but put the observable process first.
        spec.tests = [...spec.tests].sort((left, right) => Number(right.id === 'waiting') - Number(left.id === 'waiting'))
        await page.evaluate(async ({ root, spec }) => {
          const api = window.ion.projects
          let record = await api.save(root, spec, null)
          for (const test of spec.tests) record = await api.approve(root, test.id, record.revision)
          if (record.approved.length !== spec.tests.length) throw new Error('Benchmark fixture approval failed.')
        }, { root, spec })
        await capture('savedConfigIdle')
        const testButton = page.getByTestId('run-tests')
        const tests = page.getByTestId('project-tests')
        const selection = tests.getByTestId('project-test-selection')
        const status = tests.getByTestId('project-suite-status')
        const stop = tests.getByTestId('project-stop-suite')
        const done = tests.getByRole('button', { name: 'Done', exact: true })
        const assertOutcome = async (expected, cases) => {
          await stop.waitFor({ state: 'detached', timeout: cases * cCaseBudgetMs })
          assert.match((await status.textContent()) ?? '', expected)
        }
        await testButton.click()
        await selection.waitFor()
        await capture('testDialogIdle')
        const started = performance.now()
        await tests.getByTestId('project-run-suite').click()
        await stop.waitFor()
        let running
        const hasProgram = ({ members }) => members.some(({ name }) => /^program(?:\.exe)?$/i.test(name))
        result.suiteLaunchTrace = []
        const observationStarted = performance.now()
        // Compilation owns a 15 second product deadline and up to four seconds
        // of verified Windows cleanup. The previous generic 8 second observer
        // could fail before Ion's own boundary, especially after three earlier
        // C cases. Sample the actual stage instead; do not extend Ion's limit.
        await eventually(async () => {
          running = await snapshot(session)
          const elapsedMs = performance.now() - observationStarted
          if (!result.suiteLaunchTrace.length || elapsedMs - result.suiteLaunchTrace.at(-1).elapsedMs >= 250) {
            result.suiteLaunchTrace.push({ elapsedMs, status: (await status.textContent())?.trim().slice(0, 160) ?? '',
              children: running.members.filter(({ kind }) => kind === 'child').map(({ name }) => name).slice(0, 16) })
          }
          return hasProgram(running)
        }, 'No native C program was observed before Ion\'s compilation and cleanup boundary.', 19_000)
        result.suiteProgramObservedMs = performance.now() - observationStarted
        await sleep(350)
        const latest = await snapshot(session)
        result.suiteActive = hasProgram(latest) ? withCpu(running, latest) : running
        await assertOutcome(/2 passed.*1 failed.*1 unable/, spec.tests.length)
        result.suiteMs = performance.now() - started
        await done.click()
        await waitForChildren(session, children => children.every(({ name }) => /^(?:conhost|openconsole)\.exe$/i.test(name)),
          'A development subprocess remained after the suite.')
        await capture('suiteClosed')

        if (index === trials - 1 && soakSeconds) {
          const began = performance.now()
          const until = began + soakSeconds * 1000
          result.phase = 'soak'
          result.soak = []
          while (performance.now() < until) {
            const input = await responsiveness(page, project)
            const gitMs = await marker(page, () => gitButton.click(), () => gitReady.waitFor())
            await gitButton.click()
            await panel.waitFor({ state: 'detached' })
            await testButton.click()
            await selection.selectOption('pass')
            const testMs = await marker(page, () => tests.getByTestId('project-run-suite').click(),
              () => assertOutcome(/1 passed.*0 failed.*0 unable/, 1))
            await done.click()
            result.soak.push({ second: (performance.now() - began) / 1000, gitMs, testMs, input, ...(await snapshot(session)) })
            if (result.soak.length % 25 === 0) {
              console.log(`${label}: ${result.soak.length} soak rounds in ${Math.round((performance.now() - began) / 1000)} seconds`)
              await writeFile(output, JSON.stringify(report, null, 2) + '\n')
            }
            await sleep(Math.min(soakPauseMs, Math.max(0, until - performance.now())))
          }
          result.soakElapsedMs = performance.now() - began
        }
      }
      assert.deepEqual(session.errors, [])
      assert.deepEqual(session.requests, [])
      Object.assign(result, { complete: true, phase: 'complete' })
      console.log(`${label} ${index + 1}/${trials} finished`)
      return result
    } catch (error) {
      primaryError = error
      result.complete = false
      result.failure = { stage: result.phase, message: String(error).slice(0, 1000) }
      if (error?.fixtureCommand) result.fixtureFailure = { command: error.fixtureCommand,
        stdout: error.stdout, stderr: error.stderr }
      report.failure = { build: label, trial: index + 1, message: String(error).slice(0, 1000) }
      await writeFile(output, JSON.stringify(report, null, 2) + '\n')
      console.error(`${label} ${index + 1}/${trials} failed`, error)
      throw error
    } finally {
      try {
        if (session) {
          try {
            const tests = session.page.getByTestId('project-tests')
            if (primaryError && !session.page.isClosed() && await tests.isVisible()) {
              const stop = tests.getByTestId('project-stop-suite')
              if (await stop.isVisible() && await stop.isEnabled()) await stop.click()
              await stop.waitFor({ state: 'detached' })
              await tests.getByRole('button', { name: 'Done', exact: true }).click()
            }
          } finally {
            await closeAndVerify(session)
          }
          result.cleanupExitCode = session.appProcess.exitCode
          result.cleanupSignal = session.appProcess.signalCode
          result.cleanupScope = 'process-family-exit'
          result.cleanupVerified = true
        }
      } catch (cleanupError) {
        result.complete = false; result.cleanupVerified = false
        result.cleanupError = String(cleanupError).slice(0, 1000)
        if (!primaryError) throw cleanupError
      } finally { await writeFile(output, JSON.stringify(report, null, 2) + '\n') }
    }
  }

  for (let index = 0; index < trials; index++) {
    const order = values['alternate-order'] && index % 2 ? ['candidate', 'baseline'] : ['baseline', 'candidate']
    for (const label of order) {
      if (label === 'candidate') await sample(candidate, label, index)
      else if (baseline && !report.baselineUnavailable) {
        try { await sample(baseline, label, index) }
        catch (error) {
          if (!values['allow-unavailable-baseline'] || report.failure?.build !== 'baseline') throw error
          report.baselineUnavailable = { trial: index + 1, workload: report.failure, cleanupError: String(error) }
          delete report.failure
          console.error('BASELINE UNAVAILABLE. Its failed workload is retained in the report. No matched comparison can be claimed.')
          await writeFile(output, JSON.stringify(report, null, 2) + '\n')
        }
      }
    }
    await writeFile(output, JSON.stringify(report, null, 2) + '\n')
  }
})
report.complete = true
await writeFile(output, JSON.stringify(report, null, 2) + '\n')
console.log(output)
