import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { chmod, lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { promisify } from 'node:util'
import { chromium } from 'playwright-core'
import { requireVisibleDesktop, withScratch } from './desktop-harness.mjs'

assert.equal(process.platform, 'darwin', 'Use a disposable native macOS runner.')
requireVisibleDesktop()
const execute = promisify(execFile)
const run = (file, args, options = {}) => execute(file, args, { encoding: 'utf8', timeout: 30_000, ...options })
const release = JSON.parse(await readFile('package.json', 'utf8'))
const previousVersion = process.env.ION_PREVIOUS_MAC_VERSION ?? '0.9.9'
const candidateDmg = resolve(process.argv[2] ?? `release/Ion-IDE-${release.version}-mac-arm64.dmg`)
const previousDmg = resolve(process.argv[3] ?? process.env.ION_PREVIOUS_MAC_DMG ?? '')
assert.ok(previousDmg && previousDmg !== resolve('.'), 'Pass the verified previous public DMG path.')

async function waitFor(predicate, message, timeoutMs = 15_000) {
  const deadline = performance.now() + timeoutMs
  do {
    if (await predicate()) return
    await sleep(50)
  } while (performance.now() < deadline)
  throw new Error(message)
}

async function mount(image, mountpoint) {
  await mkdir(mountpoint)
  await run('/usr/bin/hdiutil', ['attach', '-readonly', '-nobrowse', '-noautoopen', '-mountpoint', mountpoint, image])
  return join(mountpoint, 'Ion IDE.app')
}

async function launch(bundle, profile) {
  const portFile = join(profile, 'DevToolsActivePort')
  await rm(portFile, { force: true })
  const executable = join(bundle, 'Contents/MacOS/Ion IDE')
  const child = spawn(executable, [`--user-data-dir=${profile}`, '--remote-debugging-port=0'], {
    stdio: 'ignore', env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined, NODE_OPTIONS: undefined },
  })
  let launchError
  child.once('error', error => { launchError = error })
  let browser
  try {
    await waitFor(async () => {
      if (launchError) throw launchError
      if (child.exitCode !== null || child.signalCode !== null) throw new Error(`Ion exited before startup (${child.exitCode ?? child.signalCode}).`)
      return Boolean(await readFile(portFile, 'utf8').catch(() => ''))
    }, 'Ion did not expose its local startup endpoint.')
    const port = (await readFile(portFile, 'utf8')).split('\n')[0]
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 10_000 })
    const context = browser.contexts()[0]
    assert.ok(context, 'Ion exposed its default browser context.')
    // CDP can accept connections before Electron has created its first window.
    const page = context.pages()[0] ?? await context.waitForEvent('page', { timeout: 10_000 })
    return { browser, child, page, portFile }
  } catch (error) {
    await browser?.close().catch(() => {})
    await quit(child).catch(cleanup => { throw new AggregateError([error, cleanup], 'Ion startup and scratch cleanup failed.') })
    throw error
  }
}

async function quit(child) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return
  const closed = once(child, 'close')
  child.kill('SIGTERM')
  await Promise.race([closed, sleep(10_000, undefined, { ref: false }).then(() => { throw new Error('Ion did not quit after SIGTERM.') })])
}

await withScratch('ion-mac-upgrade', async scratch => {
  const oldMount = join(scratch, 'previous-dmg')
  const newMount = join(scratch, 'candidate-dmg')
  const appRoot = join(scratch, 'Applications')
  const target = join(appRoot, 'Ion IDE.app')
  const profile = join(scratch, 'User Profile café')
  const workspace = join(scratch, 'Existing Workspace')
  const source = join(workspace, 'preserved.c')
  const stageBase = join(appRoot, `.ion-update-${process.pid}`)
  const stage = `${stageBase}.noindex`
  const expected = { version: 1, settings: { autoSave: false, openFullScreen: false },
    recents: [{ path: workspace, name: 'Existing Workspace', kind: 'folder', lastOpened: 1 }] }
  let oldAttached = false
  let newAttached = false
  let oldApp
  let browser
  let helper
  let failure
  try {
    const previousBundle = await mount(previousDmg, oldMount)
    oldAttached = true
    const candidateBundle = await mount(candidateDmg, newMount)
    newAttached = true
    const plistVersion = async bundle => (await run('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleShortVersionString', join(bundle, 'Contents/Info.plist')])).stdout.trim()
    assert.equal(await plistVersion(previousBundle), previousVersion)
    assert.equal(await plistVersion(candidateBundle), release.version)
    await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', previousBundle])
    await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', candidateBundle])
    await mkdir(appRoot)
    await mkdir(profile)
    await mkdir(join(profile, 'updates'), { recursive: true })
    await mkdir(workspace)
    await writeFile(source, '# Profile survives an in-place Ion upgrade.\n')
    await writeFile(join(profile, 'preferences.json'), JSON.stringify(expected))
    await run('/usr/bin/ditto', [previousBundle, target])
    await mkdir(stageBase, { mode: 0o700 })
    await rename(stageBase, stage)
    await chmod(stage, 0o700)
    await run('/usr/bin/ditto', [candidateBundle, join(stage, 'Ion IDE.app')])

    const initial = await launch(target, profile)
    oldApp = initial.child
    browser = initial.browser
    assert.equal((await initial.page.evaluate(() => window.ion.updates.status())).current, previousVersion)
    const oldPreferences = await initial.page.evaluate(() => window.ion.getPreferences())
    assert.equal(oldPreferences.settings.autoSave, false)
    assert.ok(oldPreferences.recents.some(entry => entry.path === workspace))
    const identity = await lstat(target, { bigint: true })
    const previousPid = oldApp.pid
    const updateHelper = join(target, 'Contents/Resources/ion-update')
    const helperArgs = ['--protocol', '1', '--parent', String(oldApp.pid), '--target', target, '--stage', stage,
      '--version', release.version, '--profile', profile, '--device', String(identity.dev), '--inode', String(identity.ino)]
    helper = spawn(updateHelper, helperArgs, { stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = '', stderr = ''
    helper.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk })
    helper.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk })
    const helperClosed = once(helper, 'close')
    await waitFor(() => {
      if (helper.exitCode !== null || helper.signalCode !== null) throw new Error(`Previous-version updater exited before READY: ${stderr}`)
      return stdout.includes('READY')
    }, 'Previous-version updater did not reach READY.')
    await rm(initial.portFile, { force: true })
    await browser.close()
    browser = undefined
    await quit(oldApp)
    oldApp = undefined
    const helperResult = await Promise.race([helperClosed, sleep(120_000, undefined, { ref: false }).then(() => { throw new Error('In-place upgrade helper timed out.') })])
    assert.equal(helperResult[0], 0, stderr)
    assert.equal(await plistVersion(target), release.version)
    const executable = join(target, 'Contents/MacOS/Ion IDE')
    const processRows = async () => (await run('/bin/ps', ['-axo', 'pid=,command='])).stdout.split('\n')
      .map(line => line.trim().match(/^(\d+)\s+(.*)$/)).filter(Boolean)
    const matchesUpdatedApp = row => Number(row[1]) !== previousPid
      && row[2].normalize('NFC').includes(executable.normalize('NFC'))
      && row[2].normalize('NFC').includes(`--user-data-dir=${profile}`.normalize('NFC'))
    await waitFor(async () => (await processRows()).some(matchesUpdatedApp),
      'The updated application process did not restart with the preserved profile.')
    const receipt = JSON.parse(await readFile(join(profile, 'updates/result.json'), 'utf8'))
    assert.equal(receipt.state, 'installed')
    assert.equal(receipt.version, release.version)
    const restarted = (await processRows()).find(matchesUpdatedApp)
    const restartedPid = Number(restarted[1])
    assert.match(restarted[2], /Ion IDE/)
    process.kill(restartedPid, 'SIGTERM')
    await waitFor(async () => {
      try { return !(await run('/bin/ps', ['-p', String(restartedPid), '-o', 'pid='])).stdout.trim() }
      catch (error) {
        if (error.code === 1) return true
        throw error
      }
    },
      'The updater-launched scratch app did not quit cleanly.')

    // The real updater intentionally does not enable remote debugging. Once
    // its relaunch has been verified, start the same scratch app with the
    // test-only endpoint to verify the upgraded UI and preserved profile.
    const updated = await launch(target, profile)
    oldApp = updated.child
    browser = updated.browser
    await updated.page.getByTestId('welcome').waitFor()
    assert.equal((await updated.page.evaluate(() => window.ion.updates.status())).current, release.version)
    const newPreferences = await updated.page.evaluate(() => window.ion.getPreferences())
    assert.equal(newPreferences.settings.autoSave, false)
    assert.ok(newPreferences.recents.some(entry => entry.path === workspace))
    assert.deepEqual(JSON.parse(await readFile(join(profile, 'preferences.json'), 'utf8')).settings, expected.settings)
    assert.equal(await readFile(source, 'utf8'), '# Profile survives an in-place Ion upgrade.\n')
    assert.ok((await lstat(join(profile, 'updates/rollback.zip'))).size > 0)
    console.log(`PASS actual public ${previousVersion} macOS app upgraded in place to ${release.version}; settings, workspace recents and user files survived.`)
  } catch (error) {
    failure = error
    throw error
  } finally {
    await browser?.close().catch(() => {})
    const exited = await Promise.allSettled([oldApp, helper].filter(Boolean).map(quit))
    const detached = await Promise.allSettled([
      ...(newAttached ? [run('/usr/bin/hdiutil', ['detach', newMount, '-quiet'])] : []),
      ...(oldAttached ? [run('/usr/bin/hdiutil', ['detach', oldMount, '-quiet'])] : []),
    ])
    const cleanupErrors = [...exited, ...detached].flatMap(result => result.status === 'rejected' ? [result.reason] : [])
    if (cleanupErrors.length) throw new AggregateError(failure ? [failure, ...cleanupErrors] : cleanupErrors,
      'Scratch upgrade cleanup failed.')
  }
})
