import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  archiveLegacyLearningData, legacyArchiveCount, legacyMigrationInternals, type MigrationStage,
} from '../src/main/learn/legacy-migration'

const { verifyBySha256, manifestName } = legacyMigrationInternals

async function makeProfile(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'ion-legacy-'))
}
async function exists(path: string): Promise<boolean> {
  try { await stat(path); return true } catch { return false }
}
async function sha(path: string): Promise<string> {
  return createHash('sha256').update(await readFile(path)).digest('hex')
}
/** Known legacy data with distinct contents; returns the original SHA-256 of each file. */
async function seedLegacy(userData: string): Promise<Record<string, string>> {
  await writeFile(join(userData, 'learning.json'), '{"categories":["c","python"],"topics":["pointers"]}')
  await mkdir(join(userData, 'learning-library', 'arrays'), { recursive: true })
  await writeFile(join(userData, 'learning-library', 'library.json'), '[{"id":"arrays"}]')
  await writeFile(join(userData, 'learning-library', 'arrays', 'manifest.json'), '{"id":"arrays","topics":[]}')
  await mkdir(join(userData, 'practice', 'p1'), { recursive: true })
  await writeFile(join(userData, 'practice', 'p1', 'problem.json'), '{"id":"p1","title":"Two Sum"}')
  return {
    'learning.json': await sha(join(userData, 'learning.json')),
    'learning-library/library.json': await sha(join(userData, 'learning-library', 'library.json')),
    'learning-library/arrays/manifest.json': await sha(join(userData, 'learning-library', 'arrays', 'manifest.json')),
    'practice/p1/problem.json': await sha(join(userData, 'practice', 'p1', 'problem.json')),
  }
}
/** Every original file is recoverable from the archive with its exact bytes. */
async function assertRecoverable(archive: string, originals: Record<string, string>): Promise<void> {
  for (const [rel, hash] of Object.entries(originals)) {
    const path = join(archive, rel)
    assert.ok(await exists(path), `archive preserves ${rel}`)
    assert.equal(await sha(path), hash, `archived ${rel} matches original bytes`)
  }
}
const faultAt = (target: MigrationStage) => ({ onStage: (s: MigrationStage) => { if (s === target) throw new Error('injected fault at ' + s) } })

test('happy path: SHA-256-verifies, preserves bytes, removes originals, single archive', async (t) => {
  const userData = await makeProfile(); t.after(() => rm(userData, { recursive: true, force: true }))
  const originals = await seedLegacy(userData)
  const archive = await archiveLegacyLearningData(userData)
  assert.ok(archive)
  assert.equal(await exists(join(userData, 'learning.json')), false)
  assert.equal(await exists(join(userData, 'learning-library')), false)
  assert.equal(await exists(join(userData, 'practice')), false)
  await assertRecoverable(archive!, originals)
  assert.equal(await exists(join(archive!, manifestName)), true)
  assert.equal(await legacyArchiveCount(userData), 1)
})

test('runs once; no legacy data drops a marker', async (t) => {
  const userData = await makeProfile(); t.after(() => rm(userData, { recursive: true, force: true }))
  await writeFile(join(userData, 'learning.json'), '{}')
  await archiveLegacyLearningData(userData)
  await writeFile(join(userData, 'learning.json'), '{"new":true}')
  assert.equal(await archiveLegacyLearningData(userData), undefined)
  assert.equal(await legacyArchiveCount(userData), 1)
  assert.equal(await exists(join(userData, 'learning.json')), true)

  const empty = await makeProfile(); t.after(() => rm(empty, { recursive: true, force: true }))
  assert.equal(await archiveLegacyLearningData(empty), undefined)
  assert.equal(await legacyArchiveCount(empty), 0)
})

test('SHA-256 verification rejects a same-size but different-content copy', async (t) => {
  const dir = await makeProfile(); t.after(() => rm(dir, { recursive: true, force: true }))
  await mkdir(join(dir, 'orig')); await mkdir(join(dir, 'copy'))
  await writeFile(join(dir, 'orig', 'f.json'), 'AAAA')
  await writeFile(join(dir, 'copy', 'f.json'), 'BBBB') // same size, different bytes
  await assert.rejects(verifyBySha256(join(dir, 'orig'), join(dir, 'copy'), 'f'), /SHA-256 verification failed/)
})

for (const stage of ['afterCopy', 'afterVerify'] as const) {
  test(`fault ${stage}: no archive promoted, originals intact, resumes cleanly`, async (t) => {
    const userData = await makeProfile(); t.after(() => rm(userData, { recursive: true, force: true }))
    const originals = await seedLegacy(userData)
    assert.equal(await archiveLegacyLearningData(userData, faultAt(stage)), undefined)
    // Nothing promoted; originals untouched.
    assert.equal(await legacyArchiveCount(userData), 0)
    assert.equal(await exists(join(userData, 'learning.json')), true)
    // Next launch completes from scratch into a single archive.
    const archive = await archiveLegacyLearningData(userData)
    assert.ok(archive)
    assert.equal(await legacyArchiveCount(userData), 1)
    assert.equal(await exists(join(userData, 'practice')), false)
    await assertRecoverable(archive!, originals)
  })
}

test('fault afterPromote: resumes the one verified archive, no second backup', async (t) => {
  const userData = await makeProfile(); t.after(() => rm(userData, { recursive: true, force: true }))
  const originals = await seedLegacy(userData)
  assert.equal(await archiveLegacyLearningData(userData, faultAt('afterPromote')), undefined)
  // Archive promoted, but originals not yet removed.
  assert.equal(await legacyArchiveCount(userData), 1)
  assert.equal(await exists(join(userData, 'learning.json')), true)
  // Resume: completes deletion + marker, reuses the SAME archive (no fragmentation).
  const archive = await archiveLegacyLearningData(userData)
  assert.ok(archive)
  assert.equal(await legacyArchiveCount(userData), 1)
  assert.equal(await exists(join(userData, 'learning.json')), false)
  assert.equal(await exists(join(userData, 'practice')), false)
  await assertRecoverable(archive!, originals)
})

test('fault during partial deletion: resumes and deletes the rest, originals recoverable', async (t) => {
  const userData = await makeProfile(); t.after(() => rm(userData, { recursive: true, force: true }))
  const originals = await seedLegacy(userData)
  assert.equal(await archiveLegacyLearningData(userData, faultAt('afterDelete:learning.json')), undefined)
  // First original removed, later ones still present; one verified archive exists.
  assert.equal(await exists(join(userData, 'learning.json')), false)
  assert.equal(await exists(join(userData, 'practice')), true)
  assert.equal(await legacyArchiveCount(userData), 1)
  const archive = await archiveLegacyLearningData(userData)
  assert.ok(archive)
  assert.equal(await legacyArchiveCount(userData), 1)
  assert.equal(await exists(join(userData, 'practice')), false)
  await assertRecoverable(archive!, originals) // every original still recoverable from the archive
})

test('fault beforeMarker: originals already gone, resume just writes the marker', async (t) => {
  const userData = await makeProfile(); t.after(() => rm(userData, { recursive: true, force: true }))
  const originals = await seedLegacy(userData)
  assert.equal(await archiveLegacyLearningData(userData, faultAt('beforeMarker')), undefined)
  assert.equal(await exists(join(userData, 'learning.json')), false) // all originals removed before the throw
  assert.equal(await legacyArchiveCount(userData), 1)
  const archive = await archiveLegacyLearningData(userData)
  assert.ok(archive)
  assert.equal(await legacyArchiveCount(userData), 1)
  await assertRecoverable(archive!, originals)
  // Marker now present: a further launch is a no-op.
  assert.equal(await archiveLegacyLearningData(userData), undefined)
})

test('a corrupted promoted archive is not trusted; originals (still present) are re-archived', async (t) => {
  const userData = await makeProfile(); t.after(() => rm(userData, { recursive: true, force: true }))
  const originals = await seedLegacy(userData)
  assert.equal(await archiveLegacyLearningData(userData, faultAt('afterPromote')), undefined)
  // Corrupt the promoted archive so it no longer matches its manifest.
  const root = join(userData, 'legacy-learning-backup')
  const first = (await (await import('node:fs/promises')).readdir(root)).find((n) => !n.startsWith('.'))!
  await writeFile(join(root, first, 'learning.json'), '{"tampered":true}')
  // Originals are still present, so a fresh verified archive is created from them (never deleted on an untrusted archive).
  const archive = await archiveLegacyLearningData(userData)
  assert.ok(archive)
  assert.notEqual(archive, join(root, first))
  await assertRecoverable(archive!, originals)
  assert.equal(await exists(join(userData, 'learning.json')), false)
})
