import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { archiveLegacyLearningData, legacyArchiveCount, legacyMigrationInternals } from '../src/main/learn/legacy-migration'

const { backupRoot, staging, verifyCopy } = legacyMigrationInternals

async function makeProfile(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'ion-legacy-'))
}
async function exists(path: string): Promise<boolean> {
  try { await stat(path); return true } catch { return false }
}
async function seedLegacy(userData: string): Promise<void> {
  await writeFile(join(userData, 'learning.json'), '{"categories":[],"topics":[]}')
  await mkdir(join(userData, 'learning-library'), { recursive: true })
  await writeFile(join(userData, 'learning-library', 'library.json'), '[]')
  await mkdir(join(userData, 'practice', 'p1'), { recursive: true })
  await writeFile(join(userData, 'practice', 'p1', 'problem.json'), '{"id":"p1"}')
}

test('copies and verifies legacy data, then removes the originals', async (t) => {
  const userData = await makeProfile()
  t.after(() => rm(userData, { recursive: true, force: true }))
  await seedLegacy(userData)

  const archive = await archiveLegacyLearningData(userData)
  assert.ok(archive, 'an archive folder is returned')
  // Originals removed from the active profile (only after verified backup).
  assert.equal(await exists(join(userData, 'learning.json')), false)
  assert.equal(await exists(join(userData, 'learning-library')), false)
  assert.equal(await exists(join(userData, 'practice')), false)
  // Data preserved in the archive.
  assert.equal((await readFile(join(archive!, 'learning.json'), 'utf8')).includes('categories'), true)
  assert.equal(await exists(join(archive!, 'learning-library', 'library.json')), true)
  assert.equal((await readFile(join(archive!, 'practice', 'p1', 'problem.json'), 'utf8')).includes('p1'), true)
  assert.equal(await exists(join(archive!, 'README.txt')), true)
})

test('runs once: a second launch does not create another archive or touch new data', async (t) => {
  const userData = await makeProfile()
  t.after(() => rm(userData, { recursive: true, force: true }))
  await writeFile(join(userData, 'learning.json'), '{}')

  await archiveLegacyLearningData(userData)
  assert.equal(await legacyArchiveCount(userData), 1)

  await writeFile(join(userData, 'learning.json'), '{"new":true}') // unrelated file appears later
  const second = await archiveLegacyLearningData(userData)
  assert.equal(second, undefined, 'no second migration runs')
  assert.equal(await legacyArchiveCount(userData), 1)
  assert.equal(await exists(join(userData, 'learning.json')), true, 'post-migration files are left alone')
})

test('with no legacy data present, drops a marker and archives nothing', async (t) => {
  const userData = await makeProfile()
  t.after(() => rm(userData, { recursive: true, force: true }))
  assert.equal(await archiveLegacyLearningData(userData), undefined)
  assert.equal(await legacyArchiveCount(userData), 0)
  assert.equal(await archiveLegacyLearningData(userData), undefined) // marker prevents re-scan
})

test('a partial staging dir from an interrupted run is cleaned and migration completes', async (t) => {
  const userData = await makeProfile()
  t.after(() => rm(userData, { recursive: true, force: true }))
  await seedLegacy(userData)
  // Simulate an interrupted prior run: stale staging with junk, originals still present.
  const stale = join(userData, backupRoot, staging)
  await mkdir(join(stale, 'practice'), { recursive: true })
  await writeFile(join(stale, 'junk.txt'), 'partial')

  const archive = await archiveLegacyLearningData(userData)
  assert.ok(archive)
  assert.equal(await exists(stale), false, 'stale staging removed')
  assert.equal(await exists(join(archive!, 'junk.txt')), false, 'junk not promoted')
  assert.equal(await exists(join(archive!, 'practice', 'p1', 'problem.json')), true)
  assert.equal(await exists(join(userData, 'practice')), false, 'originals removed after verified backup')
})

test('verifyCopy accepts an identical tree and rejects a mismatch', async (t) => {
  const dir = await makeProfile()
  t.after(() => rm(dir, { recursive: true, force: true }))
  await mkdir(join(dir, 'a', 'sub'), { recursive: true })
  await writeFile(join(dir, 'a', 'sub', 'f.json'), 'hello')
  await mkdir(join(dir, 'good', 'sub'), { recursive: true })
  await writeFile(join(dir, 'good', 'sub', 'f.json'), 'hello')
  await mkdir(join(dir, 'bad', 'sub'), { recursive: true })
  await writeFile(join(dir, 'bad', 'sub', 'f.json'), 'different-size')

  await verifyCopy(join(dir, 'a'), join(dir, 'good')) // identical: resolves
  await assert.rejects(verifyCopy(join(dir, 'a'), join(dir, 'bad')), /size mismatch/i)
  await mkdir(join(dir, 'missing'), { recursive: true }) // empty: file-count mismatch
  await assert.rejects(verifyCopy(join(dir, 'a'), join(dir, 'missing')), /file count mismatch/i)
})
