import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { archiveLegacyLearningData, legacyArchiveCount } from '../src/main/learn/legacy-migration'

async function makeProfile(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'ion-legacy-'))
  return dir
}
async function exists(path: string): Promise<boolean> {
  try { await stat(path); return true } catch { return false }
}

test('archives learning.json, learning-library and practice, then clears the originals', async (t) => {
  const userData = await makeProfile()
  t.after(() => rm(userData, { recursive: true, force: true }))
  await writeFile(join(userData, 'learning.json'), '{"categories":[],"topics":[]}')
  await mkdir(join(userData, 'learning-library'), { recursive: true })
  await writeFile(join(userData, 'learning-library', 'library.json'), '[]')
  await mkdir(join(userData, 'practice', 'p1'), { recursive: true })
  await writeFile(join(userData, 'practice', 'p1', 'problem.json'), '{"id":"p1"}')

  const archive = await archiveLegacyLearningData(userData)
  assert.ok(archive, 'an archive folder is returned')
  // Originals moved out of the active profile.
  assert.equal(await exists(join(userData, 'learning.json')), false)
  assert.equal(await exists(join(userData, 'learning-library')), false)
  assert.equal(await exists(join(userData, 'practice')), false)
  // Data preserved in the archive, not destroyed.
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

  // Simulate a fresh unrelated learning.json appearing after migration.
  await writeFile(join(userData, 'learning.json'), '{"new":true}')
  const second = await archiveLegacyLearningData(userData)
  assert.equal(second, undefined, 'no second migration runs')
  assert.equal(await legacyArchiveCount(userData), 1)
  assert.equal(await exists(join(userData, 'learning.json')), true, 'post-migration files are left alone')
})

test('with no legacy data present, drops a marker and archives nothing', async (t) => {
  const userData = await makeProfile()
  t.after(() => rm(userData, { recursive: true, force: true }))
  const archive = await archiveLegacyLearningData(userData)
  assert.equal(archive, undefined)
  assert.equal(await legacyArchiveCount(userData), 0)
  // Marker present so a later launch does not re-scan.
  const again = await archiveLegacyLearningData(userData)
  assert.equal(again, undefined)
})
