import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { promisify } from 'node:util'
import { chromium } from 'playwright-core'
import { eventually, requireVisibleDesktop } from './desktop-harness.mjs'
import { buildWindowsUpdater } from './windows/build-updater.mjs'
import { assertUpdaterProcessesDrained, inspectUpdaterProcesses, parseUpdaterProcessSnapshot, rememberUpdaterProcesses, updaterProcessFilter, updaterQueryStages } from './windows/updater-processes.mjs'

assert.equal(process.platform, 'win32', 'Run this installed-app test on a disposable Windows machine.')
requireVisibleDesktop()
assert.ok(process.env.LOCALAPPDATA && process.env.APPDATA)
const execute = promisify(execFile)
const quiet = { windowsHide: true, timeout: 180000 }
const version = JSON.parse(await readFile('package.json', 'utf8')).version
const installer = resolve(process.argv[2] ?? `release/Ion-IDE-${version}-windows-x64-setup.exe`)
const root = join(process.env.LOCALAPPDATA, 'Programs', 'Ion IDE')
const target = join(root, 'App', 'Ion IDE.exe')
const uninstaller = join(root, 'Uninstall.exe')
const uninstallRegistry = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\dev.ionide.desktop'
const installedProfile = join(process.env.APPDATA, 'Ion IDE')
const present = path => lstat(path).then(() => true, error => {
  if (error.code === 'ENOENT') return false
  throw error
})
assert.equal(await present(root), false, 'Do not run updater integration checks against an existing installation.')
assert.equal(await present(installedProfile), false, 'Do not run updater checks against an existing user profile.')
const scratch = await realpath(await mkdtemp(join(tmpdir(), 'ion-native-updater-')))
const profile = join(scratch, 'profile café 学习')
const stage = join(scratch, 'installer café 学习')
const helper = join(stage, 'ion-update.exe')
const setup = join(stage, `Ion-IDE-${version}-windows-x64-setup.exe`)
const hashFile = async path => createHash('sha256').update(await readFile(path)).digest('hex')
const digest = await hashFile(installer)
const installedVersion = async () => (await execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
  '(Get-Item -LiteralPath $env:ION_VERSION_FILE).VersionInfo.ProductVersion'], {
  ...quiet, env: { ...process.env, ION_VERSION_FILE: target },
})).stdout.trim().replace(/^(\d+\.\d+\.\d+)\.0$/, '$1')
let child
let browser
let updating
let restartedPid
let activePid
let phase = 'setup'
let primaryError
let installedUpdaterPending = false
const processChecks = []
const queryChecks = []
const ownedMains = new Map()
const began = performance.now()
const sourceIdentity = { commit: process.env.GITHUB_SHA ?? null, runId: process.env.GITHUB_RUN_ID ?? null,
  runAttempt: process.env.GITHUB_RUN_ATTEMPT ?? null }
const portFile = join(profile, 'DevToolsActivePort')

async function processCandidates(purpose) {
  const observation = { phase, purpose, atMs: performance.now() - began }
  queryChecks.push(observation)
  if (queryChecks.length > 32) queryChecks.shift()
  const started = performance.now()
  try {
    const { stdout, stderr } = await execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `
    $ErrorActionPreference = 'Stop'
    [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
    $watch = [Diagnostics.Stopwatch]::StartNew()
    [Console]::Error.WriteLine('ION_CIM_PHASE boot 0')
    [Console]::Error.WriteLine('ION_CIM_PHASE query-start ' + $watch.Elapsed.TotalMilliseconds.ToString([Globalization.CultureInfo]::InvariantCulture))
    $rows = @(Get-CimInstance -ClassName Win32_Process -Filter $env:ION_UPDATE_FILTER -Property ProcessId,ParentProcessId,ExecutablePath,CommandLine,CreationDate |
      Select-Object -First 65 | ForEach-Object {
        [pscustomobject]@{ pid = [int]$_.ProcessId; parent = [int]$_.ParentProcessId;
          executablePath = [string]$_.ExecutablePath; command = [string]$_.CommandLine;
          created = $_.CreationDate.ToUniversalTime().Ticks.ToString([Globalization.CultureInfo]::InvariantCulture) }
      })
    [Console]::Error.WriteLine('ION_CIM_PHASE query-end ' + $watch.Elapsed.TotalMilliseconds.ToString([Globalization.CultureInfo]::InvariantCulture))
    if ($rows.Count -gt 64) { throw 'The updater process snapshot exceeded its bound.' }
    $wireEncoding = [Text.UTF8Encoding]::new($false, $true)
    $tab = [string][char]9
    [Console]::Out.WriteLine('ION_PROCESS_SNAPSHOT' + $tab + '1')
    foreach ($row in $rows) {
      if ($row.executablePath.Length -gt 32768 -or $row.command.Length -gt 32768) {
        throw 'The updater process field exceeded its bound.'
      }
      $pathBytes = $wireEncoding.GetBytes([string]$row.executablePath)
      $commandBytes = $wireEncoding.GetBytes([string]$row.command)
      $fields = [string[]]@(
        'P'
        [string]$row.pid
        [string]$row.parent
        [string]$row.created
        [Convert]::ToBase64String($pathBytes)
        [Convert]::ToBase64String($commandBytes)
      )
      [Console]::Out.WriteLine([string]::Join($tab, $fields))
    }
    [Console]::Out.WriteLine('END' + $tab + $rows.Count.ToString([Globalization.CultureInfo]::InvariantCulture))
    [Console]::Out.Flush()
    [Console]::Error.WriteLine('ION_CIM_PHASE serialization-end ' + $watch.Elapsed.TotalMilliseconds.ToString([Globalization.CultureInfo]::InvariantCulture))
  `], { ...quiet, timeout: 10000, maxBuffer: 512 * 1024,
      env: { ...process.env, ION_UPDATE_FILTER: updaterProcessFilter(target) } })
    const rows = parseUpdaterProcessSnapshot(stdout)
    observation.rows = rows.length
    observation.stages = updaterQueryStages(stderr)
    return rows
  } catch (error) {
    observation.error = { code: error.code, signal: error.signal, killed: error.killed,
      stdoutBytes: Buffer.byteLength(error.stdout ?? ''), stderrBytes: Buffer.byteLength(error.stderr ?? '') }
    observation.stages = updaterQueryStages(error.stderr)
    throw error
  } finally { observation.elapsedMs = performance.now() - started }
}

function inspectCandidates(rows, previous, purpose) {
  const inspected = inspectUpdaterProcesses(rows, { target, profile, previous })
  // Retain ownership as soon as observed, even if a later frame check or the
  // caller fails before assigning activePid. This does not select ambiguous
  // mains for normal interaction; teardown can recheck each exact identity.
  rememberUpdaterProcesses(ownedMains, inspected)
  processChecks.push({ phase, purpose, previous: previous ?? null, mainCount: inspected.mainCount,
    selectedPid: inspected.selected?.pid ?? null, candidates: inspected.facts })
  if (processChecks.length > 12) processChecks.shift()
  return inspected
}

async function saveProcessChecks() {
  await mkdir('performance-results', { recursive: true })
  await writeFile('performance-results/windows-updater-diagnostics.json', JSON.stringify({
    phase, checksComplete: false, sourceIdentity, processChecks, queryChecks,
  }, null, 2) + '\n')
}

// .NET MainWindowHandle/CloseMainWindow excludes hidden windows. CI launches
// this disposable app with windowsHide, so enumerate its actual owned Chromium
// frame instead and use the ordinary WM_CLOSE route, never TerminateProcess.
const nativeWindows = `
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class IonUpdateWindows {
  private delegate bool Callback(IntPtr window, IntPtr data);
  [DllImport("user32.dll")] private static extern bool EnumWindows(Callback callback, IntPtr data);
  [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr window, out uint owner);
  [DllImport("user32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)] private static extern int GetClassNameW(IntPtr window, StringBuilder name, int size);
  [DllImport("user32.dll", SetLastError = true, ExactSpelling = true)] private static extern bool PostMessageW(IntPtr window, uint message, UIntPtr wParam, IntPtr lParam);
  public static IntPtr[] Find(uint process) {
    List<IntPtr> found = new List<IntPtr>();
    EnumWindows(delegate(IntPtr window, IntPtr data) {
      uint owner; GetWindowThreadProcessId(window, out owner);
      if (owner == process) {
        StringBuilder name = new StringBuilder(256);
        GetClassNameW(window, name, name.Capacity);
        if (name.ToString().StartsWith("Chrome_WidgetWin_", StringComparison.Ordinal)) found.Add(window);
      }
      return true;
    }, IntPtr.Zero);
    return found.ToArray();
  }
  public static bool RequestClose(IntPtr window) { return PostMessageW(window, 0x0010, UIntPtr.Zero, IntPtr.Zero); }
}
`

async function ownedWindows(pid, closeWindows = false) {
  assert.ok(Number.isSafeInteger(pid) && pid > 0)
  const known = [...ownedMains.values()].filter(row => row.pid === pid)
  const selected = known.length === 1 ? known[0] : inspectCandidates(await processCandidates('native-frame-selection'),
    undefined, closeWindows ? 'normal-close' : 'native-frame').selected
  assert.ok(selected?.pid === pid, 'Refusing to act outside the unique exact disposable Ion main process/profile.')
  const script = `
    $ErrorActionPreference = 'Stop'
    $owner = Get-CimInstance Win32_Process -Filter ('ProcessId = ' + $env:ION_UPDATE_PID)
    if (!$owner -or $owner.ExecutablePath -ne $env:ION_UPDATE_TARGET -or
        $owner.CommandLine -cne $env:ION_UPDATE_COMMAND -or
        $owner.CreationDate.ToUniversalTime().Ticks.ToString([Globalization.CultureInfo]::InvariantCulture) -cne $env:ION_UPDATE_CREATED) {
      throw 'Refusing to act on a process outside the exact disposable Ion profile.'
    }
    Add-Type -TypeDefinition @'
${nativeWindows}
'@
    $windows = @([IonUpdateWindows]::Find([uint32]$env:ION_UPDATE_PID))
    if ($env:ION_UPDATE_CLOSE -eq '1') {
      if ($windows.Count -eq 0) { throw 'No owned Ion frame accepted a normal close request.' }
      foreach ($window in $windows) {
        if (![IonUpdateWindows]::RequestClose($window)) { throw 'The owned Ion frame could not receive WM_CLOSE.' }
      }
    }
    $windows.Count
  `
  const { stdout } = await execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    ...quiet, env: { ...process.env, ION_UPDATE_PID: String(pid), ION_UPDATE_TARGET: target,
      ION_UPDATE_COMMAND: selected.command, ION_UPDATE_CREATED: selected.created,
      ION_UPDATE_CLOSE: closeWindows ? '1' : '0' },
  })
  return Number(stdout.trim())
}

async function stopOwnedMain(row) {
  const { stdout } = await execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `
    $ErrorActionPreference = 'Stop'
    $owner = Get-CimInstance -ClassName Win32_Process -Filter ('ProcessId = ' + [uint32]$env:ION_UPDATE_PID) -Property ProcessId,ExecutablePath,CommandLine,CreationDate
    if (!$owner) { 'already-exited'; exit 0 }
    if ($owner.ExecutablePath -ne $env:ION_UPDATE_TARGET -or $owner.CommandLine -cne $env:ION_UPDATE_COMMAND -or
        $owner.CreationDate.ToUniversalTime().Ticks.ToString([Globalization.CultureInfo]::InvariantCulture) -cne $env:ION_UPDATE_CREATED) {
      throw 'Refusing teardown of a reused PID or a different application/profile.'
    }
    & (Join-Path $env:SystemRoot 'System32\\taskkill.exe') /PID $env:ION_UPDATE_PID /T /F
    if ($LASTEXITCODE -ne 0) { throw 'The owned application tree did not terminate.' }
  `], { ...quiet, timeout: 10000, env: { ...process.env, ION_UPDATE_PID: String(row.pid),
    ION_UPDATE_TARGET: target, ION_UPDATE_COMMAND: row.command, ION_UPDATE_CREATED: row.created } })
  return stdout.trim().slice(0, 1000)
}

async function close(pid, page) {
  if (page && !page.isClosed()) {
    // Use the live renderer for the initially CDP-attached session. Context
    // destruction is expected only if the real window/process actually exits.
    await page.evaluate(() => window.close()).catch(error => {
      if (!/closed|destroyed/i.test(error.message)) throw error
    })
  } else await ownedWindows(pid, true)
  await eventually(async () => {
    try { process.kill(pid, 0); return false } catch { return true }
  }, 'The owned test application did not close normally.', 20000)
}

async function connect() {
  let port
  await eventually(async () => {
    port = Number(await readFile(portFile, 'utf8').then(text => text.split(/\r?\n/)[0], () => ''))
    if (!port) return false
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/version`)
      return response.ok
    } catch { return false }
  }, 'The owned app did not start its local test endpoint.', 30000)
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`)
  const context = browser.contexts()[0]
  const page = context.pages()[0] ?? await context.waitForEvent('page', { timeout: 20000 })
  await page.getByTestId('welcome').waitFor({ timeout: 20000 })
  return page
}

function args(extra = {}) {
  return Object.entries({ '--parent': String(activePid ?? child.pid), '--installer': setup, '--target': target,
    '--sha256': digest, '--version': version, '--profile': profile, ...extra }).flat()
}

async function findRestart(previous) {
  let foundPid
  try {
    await eventually(async () => {
      const inspected = inspectCandidates(await processCandidates('restart-selection'), previous, 'restart-selection')
      foundPid = inspected.selected?.pid
      return Boolean(foundPid)
    }, 'Ion did not restart with the same private profile.', 30000)
    // A native window and a fresh creation-identity recheck establish that the
    // uniquely selected exact-profile main got beyond process launch.
    await eventually(async () => await ownedWindows(foundPid) > 0,
      'The restarted Ion process did not create its native frame.', 30000)
  } catch (error) {
    await saveProcessChecks().catch(reason => console.error('Restart candidate receipt unavailable:', reason?.message ?? reason))
    throw error
  }
  await saveProcessChecks()
  return foundPid
}

async function registryValue(name, view = 32) {
  try {
    const { stdout } = await execute('reg.exe', ['query', uninstallRegistry, '/v', name, `/reg:${view}`], quiet)
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const value = stdout.match(new RegExp(`^\\s*${escaped}\\s+REG_SZ\\s+(.+)$`, 'm'))
    assert.ok(value, `Expected a string value for ${name}.`)
    return value[1].trim()
  } catch (error) {
    if (error.code === 1) return null
    throw error
  }
}

async function rejected(extra, code) {
  await assert.rejects(execute(helper, args(extra), quiet), error => error.code === code)
  assert.equal(child.exitCode, null, 'A rejected update must not stop Ion.')
}

async function begin(extra = {}) {
  let ready = ''
  let errors = ''
  updating = spawn(helper, args(extra), { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  updating.stdout.setEncoding('utf8').on('data', text => { ready += text })
  updating.stderr.setEncoding('utf8').on('data', text => { errors += text })
  const updated = once(updating, 'exit')
  await eventually(() => {
    assert.equal(updating.exitCode, null, errors)
    return ready.includes('READY\n')
  }, 'The updater did not validate and acknowledge readiness.', 30000)
  return { updated, error: () => errors }
}

async function diagnostics(error) {
  try { inspectCandidates(await processCandidates('final-diagnostics'), undefined, 'final-diagnostics') }
  catch (reason) {
    processChecks.push({ phase, purpose: 'final-diagnostics', unavailable: String(reason?.message ?? reason).slice(0, 500) })
    if (processChecks.length > 12) processChecks.shift()
  }
  const report = { phase, checksComplete: !error && phase === 'complete', sourceIdentity, processChecks, queryChecks,
    primary: error ? { message: String(error?.message ?? error).slice(0, 3000), code: error?.code } : null, receipts: {}, layout: [] }
  for (const [name, path] of [['stage', join(stage, 'result.json')], ['profile', join(profile, 'updates', 'result.json')]]) {
    try {
      const info = await lstat(path)
      if (!info.isFile() || info.isSymbolicLink() || info.size > 4096) throw new Error('Invalid receipt size/type')
      const value = JSON.parse(await readFile(path, 'utf8'))
      report.receipts[name] = Object.fromEntries(['schemaVersion', 'state', 'version', 'message', 'backupBytes', 'backupMs', 'rollbackOperation', 'rollbackError']
        .filter(key => typeof value[key] === 'string' || typeof value[key] === 'number').map(key => [key, value[key]]))
    } catch (reason) { report.receipts[name] = { unavailable: reason.code ?? reason.message } }
  }
  const backups = (await readdir(root).catch(() => [])).filter(name => /^\.ion-update-(?:backup|failed)-[a-f0-9]{32}$/.test(name)).slice(0, 8)
  for (const relative of ['App/Ion IDE.exe', 'Uninstall.exe', ...backups.flatMap(name => [name, name + '/App/Ion IDE.exe', name + '/Ion IDE.exe', name + '/Uninstall.exe'])]) {
    try {
      const info = await lstat(join(root, ...relative.split('/')))
      const item = { relative, size: info.size, directory: info.isDirectory(), symlink: info.isSymbolicLink() }
      // Files here belong only to the disposable install. Hash bounded files;
      // never print document contents or unrestricted directory listings.
      if (info.isFile() && !info.isSymbolicLink() && info.size < 256 * 1024 * 1024) {
        item.sha256 = createHash('sha256').update(await readFile(join(root, ...relative.split('/')))).digest('hex')
      }
      report.layout.push(item)
    } catch (reason) { report.layout.push({ relative, unavailable: reason.code ?? reason.message }) }
  }
  if (error) console.error('PRIMARY WINDOWS UPDATER FAILURE:', error?.stack ?? error)
  console.error('WINDOWS UPDATER DIAGNOSTICS:', JSON.stringify(report))
  await mkdir('performance-results', { recursive: true })
  await writeFile('performance-results/windows-updater-diagnostics.json', JSON.stringify(report, null, 2) + '\n')
}

try {
  await mkdir(profile)
  await mkdir(stage)
  await copyFile(installer, setup)
  await buildWindowsUpdater(helper, 'x64')
  await execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    '$v=(Get-Item -LiteralPath $env:ION_UPDATE_HELPER).VersionInfo; if($v.CompanyName -cne $env:ION_UPDATE_PUBLISHER -or $v.ProductVersion -cne $env:ION_UPDATE_VERSION) { throw "Updater VERSIONINFO did not match publisher/version" }'],
  { ...quiet, env: { ...process.env, ION_UPDATE_HELPER: helper, ION_UPDATE_VERSION: version,
    ION_UPDATE_PUBLISHER: process.env.ION_WIN_SIGN === '1' ? process.env.ION_WIN_SIGN_PUBLISHER : 'Ion IDE' } })
  const workspace = join(scratch, 'Editor workspace café 学习')
  const sourceText = '#include <stdio.h>\nint main(void) { return 0; }\n'
  await mkdir(workspace)
  const prefs = JSON.stringify({ version: 1, settings: { autoSave: false, openFullScreen: false, checkUpdatesOnLaunch: false },
    recents: [{ path: workspace, name: basename(workspace), kind: 'folder', lastOpened: 1 }] })
  await writeFile(join(profile, 'preferences.json'), prefs)
  await writeFile(join(workspace, 'user-code.c'), sourceText)
  await writeFile(`${setup}:Zone.Identifier`, '[ZoneTransfer]\r\nZoneId=3\r\n')
  // Prefer the actual previous release to prove an upgrade, not just a reinstall.
  const initial = process.env.ION_PREVIOUS_WINDOWS_INSTALLER ? resolve(process.env.ION_PREVIOUS_WINDOWS_INSTALLER) : installer
  const initialVersion = process.env.ION_PREVIOUS_WINDOWS_VERSION ?? '0.9.6'
  const actualPublicUpgrade = Boolean(process.env.ION_PREVIOUS_WINDOWS_INSTALLER && initialVersion === '0.10.0')
  if (actualPublicUpgrade) {
    assert.equal(await hashFile(initial), 'ff86a1a5e826964e582139094cdba440ebc1f38fde2caa213260b9ea8dec2f8b',
      'Initial setup must be the published v0.10.0 Windows installer.')
  }
  await execute(initial, ['/S'], quiet)
  assert.equal(await installedVersion(), process.env.ION_PREVIOUS_WINDOWS_INSTALLER ? initialVersion : version)
  await writeFile(join(root, 'App', 'unowned-test-file.txt'), 'Preserve this file')
  child = spawn(target, [`--user-data-dir=${profile}`, '--remote-debugging-port=0'], { stdio: 'ignore', windowsHide: true })
  const page = await connect()
  assert.equal((await page.evaluate(() => window.ion.updates.status())).current,
    process.env.ION_PREVIOUS_WINDOWS_INSTALLER ? initialVersion : version)
  console.log('PASS real installed Ion starts with a separate Unicode test profile.')

  phase = 'security-rejections'

  await rejected({ '--target': join(scratch, 'Ion IDE.exe') }, 3)
  await rejected({ '--parent': String(process.pid) }, 4)
  await rejected({ '--sha256': '0'.repeat(64) }, 5)
  await rejected({ '--version': '999.0.0' }, 5)
  await rejected({ '--timeout-ms': '25' }, 6)
  const timedOut = JSON.parse(await readFile(join(stage, 'result.json'), 'utf8'))
  assert.equal(timedOut.state, 'failed')
  assert.match(timedOut.message, /did not exit/)
  assert.equal(await readFile(join(root, 'App', 'unowned-test-file.txt'), 'utf8'), 'Preserve this file')
  assert.equal(await readFile(`${setup}:Zone.Identifier`, 'utf8'), '[ZoneTransfer]\r\nZoneId=3\r\n')
  assert.deepEqual(JSON.parse(await readFile(join(profile, 'updates', 'result.json'), 'utf8')), timedOut)
  console.log('PASS wrong target, unrelated parent, wrong checksum/version and natural-exit timeout preserve the running application.')

  const originalInstalledHash = await hashFile(target)
  const originalUninstallerHash = await hashFile(uninstaller)
  const originalVersions = await Promise.all([32, 64].map(view => registryValue('DisplayVersion', view)))
  phase = 'interrupted-before-parent-exit'
  const interrupted = await begin()
  assert.equal(updating.kill(), true, 'The test-owned helper terminated while still waiting.')
  const interruption = await Promise.race([interrupted.updated, sleep(10000, undefined, { ref: false }).then(() => null)])
  assert.ok(interruption && interruption[0] !== 0, 'The interrupted helper must exit unsuccessfully.')
  assert.equal(child.exitCode, null, 'Interrupting the helper must leave Ion running.')
  assert.equal(await hashFile(target), originalInstalledHash)
  assert.equal(await hashFile(uninstaller), originalUninstallerHash)
  assert.deepEqual(await Promise.all([32, 64].map(view => registryValue('DisplayVersion', view))), originalVersions)
  assert.equal((await readdir(root)).some(name => name.startsWith('.ion-update-backup-')), false)
  console.log('PASS interruption before natural quit leaves the installed files and registration intact.')

  // A tiny explicitly-owned test installer corrupts only this disposable
  // installed executable, uninstaller and version metadata before failing.
  // This proves rollback restores real bytes and the exact old DisplayVersion.
  const failureSetup = join(stage, 'failure-fixture.exe')
  const failureSource = [
    'Unicode true', 'Name "Ion updater failure fixture"', 'OutFile "failure-fixture.exe"',
    'RequestExecutionLevel user', `VIProductVersion "${version}.0"`,
    `VIAddVersionKey "ProductVersion" "${version}"`, 'Section',
    'ClearErrors',
    'FileOpen $0 "$LOCALAPPDATA\\Programs\\Ion IDE\\App\\Ion IDE.exe" w',
    'IfErrors failed',
    'FileWrite $0 "Deliberately damaged disposable test executable"', 'FileClose $0',
    'ClearErrors',
    'FileOpen $0 "$LOCALAPPDATA\\Programs\\Ion IDE\\Uninstall.exe" w',
    'IfErrors failed',
    'FileWrite $0 "Deliberately damaged disposable test uninstaller"', 'FileClose $0',
    'ClearErrors',
    'WriteRegStr HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\dev.ionide.desktop" "DisplayVersion" "999.9.9"',
    'WriteRegStr HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\dev.ionide.desktop" "IonUpdaterTestMarker" "Preserve unrelated registry values"',
    'IfErrors failed',
    'FileOpen $0 "$LOCALAPPDATA\\Programs\\Ion IDE\\updater-fixture-mutated.txt" w',
    'FileWrite $0 "The disposable executable was changed"', 'FileClose $0', 'failed:',
    'SetErrorLevel 77', 'Quit', 'SectionEnd', '',
  ].join('\n')
  await writeFile(join(stage, 'failure-fixture.nsi'), failureSource)
  const makensis = process.env.ION_MAKENSIS ?? join(process.env['ProgramFiles(x86)'], 'NSIS', 'makensis.exe')
  await execute(makensis, ['/V2', 'failure-fixture.nsi'], { ...quiet, cwd: stage })
  phase = 'failing-installer-rollback'
  const failedInstall = await begin({ '--installer': failureSetup,
    '--sha256': createHash('sha256').update(await readFile(failureSetup)).digest('hex') })
  await rm(portFile, { force: true })
  await close(child.pid, page)
  assert.deepEqual(await Promise.race([failedInstall.updated, sleep(180000, undefined, { ref: false }).then(() => 'timeout')]),
    [8, null], failedInstall.error())
  const rollback = JSON.parse(await readFile(join(stage, 'result.json'), 'utf8'))
  assert.equal(rollback.state, 'failed')
  assert.match(rollback.message, /previous application and installer metadata were restored/)
  assert.equal(await readFile(join(root, 'updater-fixture-mutated.txt'), 'utf8'), 'The disposable executable was changed')
  await rm(join(root, 'updater-fixture-mutated.txt'))
  assert.equal(await hashFile(target), originalInstalledHash)
  assert.equal(await hashFile(uninstaller), originalUninstallerHash)
  assert.deepEqual(await Promise.all([32, 64].map(view => registryValue('DisplayVersion', view))), originalVersions)
  assert.equal(await registryValue('IonUpdaterTestMarker'), 'Preserve unrelated registry values')
  assert.ok(rollback.backupBytes > 0 && rollback.backupMs >= 0)
  activePid = await findRestart(child.pid)
  console.log('PASS a failing native installer damages the disposable executable/uninstaller/DisplayVersion; rollback restores exact bytes and versions, preserves unrelated registry values and restarts the same profile.')

  // This integration fixture is locally built, not an internet download. The
  // previous rejection cases verify an Internet-zone mark is retained. Use the
  // Local-Machine zone for unattended setup; never auto-approve SmartScreen or
  // remove marks from a user's downloaded installer. A real marked installer
  // may require native user consent and is a separate manual release check.
  await writeFile(`${setup}:Zone.Identifier`, '[ZoneTransfer]\r\nZoneId=0\r\n')

  phase = 'real-upgrade'
  let receiptPath = join(stage, 'result.json')
  let priorPid = activePid
  if (actualPublicUpgrade) {
    // Drive the installed, published v0.10.0 app's normal Install and Restart
    // action from a verified candidate staged in a fresh disposable profile
    // cache. The unpublished candidate needs no live release or feed changes.
    await close(priorPid)
    activePid = undefined
    await Promise.race([browser.close().catch(() => {}), sleep(2000, undefined, { ref: false })])
    browser = undefined
    const updateCache = join(profile, 'updates')
    const folder = await mkdtemp(join(updateCache, 'Ion Update '))
    const name = basename(setup)
    const cached = join(folder, name)
    await copyFile(setup, cached)
    await writeFile(`${cached}:Zone.Identifier`, '[ZoneTransfer]\r\nZoneId=0\r\n')
    assert.equal(await hashFile(cached), digest)
    await writeFile(join(updateCache, 'ready.json'), JSON.stringify({ folder: basename(folder), release: {
      tag_name: 'v' + version, draft: false, prerelease: false,
      assets: [{ name, state: 'uploaded', size: (await lstat(cached)).size, digest: 'sha256:' + digest,
        browser_download_url: `https://github.com/Vaddi-Srisanth/Ion_IDE/releases/download/v${version}/${name}` }],
    } }))
    await rm(join(updateCache, 'result.json'), { force: true })
    await rm(portFile, { force: true })
    child = spawn(target, [`--user-data-dir=${profile}`, '--remote-debugging-port=0'], { stdio: 'ignore', windowsHide: true })
    priorPid = child.pid
    const exited = once(child, 'exit')
    const installedPage = await connect()
    assert.deepEqual(await installedPage.evaluate(() => window.ion.updates.status()), {
      current: '0.10.0', latest: version, state: 'available', name, bytes: (await lstat(cached)).size, ready: true,
    })
    installedUpdaterPending = true
    const pendingInstall = installedPage.evaluate(() => window.ion.updates.install())
      .catch(error => {
        if (!/closed|destroyed|terminated/i.test(error.message)) return error
        return undefined
      })
    const oldExit = await Promise.race([exited, pendingInstall.then(result => result instanceof Error ? result : exited),
      sleep(60000, undefined, { ref: false }).then(() => null)])
    if (oldExit instanceof Error) throw oldExit
    assert.deepEqual(oldExit, [0, null], 'Install and Restart requests a clean shutdown of the public v0.10.0 app.')
    receiptPath = join(folder, 'result.json')
    await eventually(() => present(receiptPath), 'The v0.10.0 native helper did not leave its install result.', 180000)
    installedUpdaterPending = false
    assert.equal(await readFile(`${cached}:Zone.Identifier`, 'utf8'), '[ZoneTransfer]\r\nZoneId=0\r\n')
    console.log('PASS published v0.10.0 invokes its own installed updater from Install and Restart.')
  } else {
    const successful = await begin()
    await assert.rejects(writeFile(setup, 'untrusted replacement'), error => ['EBUSY', 'EACCES', 'EPERM'].includes(error.code))
    assert.equal(await hashFile(setup), digest)
    assert.equal(await readFile(`${setup}:Zone.Identifier`, 'utf8'), '[ZoneTransfer]\r\nZoneId=0\r\n')
    assert.doesNotThrow(() => process.kill(priorPid, 0), 'The updater waits without killing its parent.')
    await rm(portFile, { force: true })
    await close(priorPid)
    activePid = undefined
    assert.deepEqual(await Promise.race([successful.updated, sleep(180000, undefined, { ref: false }).then(() => 'timeout')]),
      [0, null], successful.error())
  }
  const receipt = JSON.parse(await readFile(receiptPath, 'utf8'))
  assert.equal(receipt.state, 'installed')
  assert.equal(receipt.version, version)
  assert.equal(await installedVersion(), version)
  // Identify only the app restarted by the helper with our exact private profile.
  restartedPid = await findRestart(priorPid)
  assert.ok(Number.isSafeInteger(restartedPid) && restartedPid > 0 && restartedPid !== priorPid)
  const afterUpgrade = JSON.parse(await readFile(join(profile, 'preferences.json'), 'utf8'))
  assert.equal(afterUpgrade.settings.autoSave, false)
  assert.ok(afterUpgrade.recents.some(entry => entry.path === workspace && entry.kind === 'folder'))
  assert.equal(await readFile(join(root, 'App', 'unowned-test-file.txt'), 'utf8'), 'Preserve this file')
  assert.equal(await readFile(join(workspace, 'user-code.c'), 'utf8'), sourceText)
  assert.equal(await present(join(root, 'App', 'resources', 'ion-update.exe')), true)
  await close(restartedPid)
  restartedPid = undefined
  await rm(join(root, 'App', 'unowned-test-file.txt'))
  console.log('PASS installed upgrade restarts the same Unicode profile and preserves settings, workspace recents, source and unowned files.')
  phase = 'complete'
  await diagnostics()
} catch (error) {
  primaryError = error
  // Print the primary failure before teardown can encounter a damaged binary.
  console.error('PRIMARY WINDOWS UPDATER FAILURE PHASE:', phase, error?.stack ?? error)
  try { await diagnostics(error) } catch (reason) { console.error('Updater diagnostics unavailable:', reason?.message ?? reason) }
  throw error
} finally {
  const cleanupErrors = []
  const cleanupActions = []
  const safely = async (label, operation) => {
    try { await operation(); cleanupActions.push({ label, complete: true }); return true } catch (error) {
      cleanupErrors.push(error)
      cleanupActions.push({ label, complete: false, message: String(error?.message ?? error).slice(0, 1000) })
      console.error('Windows updater teardown warning:', label, error?.message ?? error)
      return false
    }
  }
  // Stop an in-flight updater first: killing its parent application first could
  // otherwise let the updater install/restart a new main after discovery.
  if (updating?.exitCode === null && updating.signalCode === null) await safely('owned update process', () =>
    execute('taskkill.exe', ['/PID', String(updating.pid), '/T', '/F'], { ...quiet, timeout: 10000 }))
  let discovered = false
  let drained = false
  // The published app launches its own helper. If it has not finished, do not
  // kill its waiting parent or remove the files it may still be using.
  if (installedUpdaterPending) child?.unref()
  else {
    discovered = await safely('final exact fixture process discovery', async () => {
      inspectCandidates(await processCandidates('teardown-discovery'), undefined, 'teardown-discovery')
    })
    // The initially spawned handle remains an independent ownership fact when a
    // CIM observer fails before its first usable snapshot. Never use this branch
    // for a restart PID discovered by process name alone.
    if (child?.exitCode === null && child.signalCode === null && ![...ownedMains.values()].some(row => row.pid === child.pid)) {
      await safely('initial spawned application tree', () =>
        execute('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { ...quiet, timeout: 10000 }))
    }
    for (const row of ownedMains.values()) await safely(`exact owned application ${row.pid}:${row.created}`, () => stopOwnedMain(row))
    drained = await safely('verify every disposable target process role has exited', async () => {
      const rows = await processCandidates('teardown-verification')
      inspectCandidates(rows, undefined, 'teardown-verification')
      assertUpdaterProcessesDrained(rows)
    })
  }
  if (browser) await safely('test CDP connection', () => Promise.race([browser.close(), sleep(2000)]))
  const processCleanupComplete = discovered && drained && cleanupErrors.length === 0
  if (processCleanupComplete) {
    await safely('fixture marker', () => rm(join(root, 'App', 'unowned-test-file.txt'), { force: true }))
    await safely('mutation proof', () => rm(join(root, 'updater-fixture-mutated.txt'), { force: true }))
    await safely('disposable uninstaller', async () => {
      if (await present(uninstaller)) await execute(uninstaller, ['/S'], quiet)
    })
    await safely('private test folder', () => rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }))
  } else console.error('Preserving disposable installation and scratch: exact process cleanup is unverified.')
  await safely('final cleanup receipt', async () => {
    const path = 'performance-results/windows-updater-diagnostics.json'
    const previous = await readFile(path, 'utf8').then(JSON.parse, () => ({ phase, sourceIdentity, checksComplete: false }))
    await writeFile(path, JSON.stringify({ ...previous, checksComplete: previous.checksComplete && cleanupErrors.length === 0,
      queryChecks, teardown: { processCleanupComplete, scratchPreserved: !processCleanupComplete, actions: cleanupActions } }, null, 2) + '\n')
  })
  if (!primaryError && cleanupErrors.length) throw new AggregateError(cleanupErrors, 'The updater passed, but its disposable resources did not clean up.')
}
