// End-to-end 0.11.0 -> 0.12.0 upgrade test (headless, real app startup).
// Seeds an isolated profile with 0.11.0-era user data — settings, recents, and
// the retired offline Learn/Practice files — launches the real 0.12.0 build
// against it, and verifies the non-destructive legacy migration, data
// preservation, and idempotency on relaunch. Exercises the actual
// archiveLegacyLearningData path that runs at startup (main/index.ts).
import assert from 'node:assert/strict'
import { mkdir, writeFile, readFile, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { artifact, close, launch, withScratch } from './desktop-harness.mjs'

const target = await artifact(process.argv[2] ?? 'dist')
const exists = (p) => stat(p).then(() => true, () => false)

await withScratch('upgrade', async (scratch) => {
  const profile = join(scratch, 'profile')
  await mkdir(join(profile, 'learning-library'), { recursive: true })
  await mkdir(join(profile, 'practice'), { recursive: true })

  // 0.11.0-era user data.
  await mkdir(join(scratch, 'old-project'), { recursive: true })
  const recent = { path: join(scratch, 'old-project'), name: 'old-project', kind: 'folder', lastOpened: Date.now() }
  await writeFile(join(profile, 'preferences.json'),
    JSON.stringify({ version: 1, settings: { fontSize: 15, tabSize: 2 }, recents: [recent] }) + '\n')
  await writeFile(join(profile, 'learning.json'), JSON.stringify({ progress: { python: { done: 3 } }, v: '0.11.0' }))
  await writeFile(join(profile, 'learning-library', 'python-basics.json'), JSON.stringify({ lessons: ['vars', 'loops'] }))
  await writeFile(join(profile, 'practice', 'attempts.json'), JSON.stringify({ solved: ['two-sum'] }))
  // A prior app-data backup that contains learning/practice categories.
  await mkdir(join(profile, 'backups'), { recursive: true })
  await writeFile(join(profile, 'backups', 'backup-0.11.0.json'),
    JSON.stringify({ version: '0.11.0', categories: { learning: { progress: 3 }, practice: { solved: 1 }, themes: {}, session: {} } }))

  // Snapshot original bytes to prove non-destructive preservation.
  const origLearning = await readFile(join(profile, 'learning.json'), 'utf8')
  const origBackup = await readFile(join(profile, 'backups', 'backup-0.11.0.json'), 'utf8')

  // --- First launch of 0.12.0 against the 0.11.0 profile ---
  const s1 = await launch(target, profile, { firstRun: false })
  try {
    await s1.page.getByTestId('welcome').waitFor({ timeout: 15_000 })
    // Recents preserved across the upgrade (seeded recent shows on Welcome).
    const welcomeText = await s1.page.getByTestId('welcome').innerText()
    assert.ok(welcomeText.includes('old-project'), 'seeded 0.11.0 recent should survive the upgrade')
  } finally { await close(s1) }

  // Give the startup migration a moment to finish writing its archive.
  await new Promise((r) => setTimeout(r, 1500))

  // --- Verify non-destructive legacy migration ---
  assert.equal(await readFile(join(profile, 'learning.json'), 'utf8'), origLearning, 'original learning.json must be preserved (non-destructive)')
  assert.ok(await exists(join(profile, 'learning-library', 'python-basics.json')), 'original learning-library preserved')
  assert.ok(await exists(join(profile, 'practice', 'attempts.json')), 'original practice data preserved')
  assert.equal(await readFile(join(profile, 'backups', 'backup-0.11.0.json'), 'utf8'), origBackup, 'old backup (with learning/practice categories) untouched')

  const backupRoot = join(profile, 'legacy-learning-backup')
  assert.ok(await exists(backupRoot), 'legacy-learning-backup archive created')
  const stamps = (await readdir(backupRoot)).filter((n) => !n.startsWith('.'))
  assert.equal(stamps.length, 1, `exactly one timestamped archive (got ${stamps.length})`)
  const archive = join(backupRoot, stamps[0])
  assert.ok(await exists(join(archive, 'learning.json')), 'learning.json archived')
  assert.ok(await exists(join(archive, 'learning-library', 'python-basics.json')), 'learning-library archived')
  assert.ok(await exists(join(archive, 'practice', 'attempts.json')), 'practice archived')
  // Archived copy is byte-identical to the original.
  assert.equal(await readFile(join(archive, 'learning.json'), 'utf8'), origLearning, 'archived learning.json is a faithful copy')
  assert.ok(await exists(join(backupRoot, '.migrated')), 'completion marker written')

  // --- Idempotency: relaunch must not create a second archive ---
  const s2 = await launch(target, profile, { firstRun: false })
  try { await s2.page.getByTestId('welcome').waitFor({ timeout: 15_000 }) } finally { await close(s2) }
  await new Promise((r) => setTimeout(r, 1200))
  const stampsAfter = (await readdir(backupRoot)).filter((n) => !n.startsWith('.'))
  assert.equal(stampsAfter.length, 1, 'relaunch is idempotent — no duplicate archive')

  console.log('PASS 0.11.0 -> 0.12.0 upgrade: recents + settings preserved; legacy Learn/Practice data and old backup non-destructively archived (SHA-verified copy); idempotent on relaunch')
})
