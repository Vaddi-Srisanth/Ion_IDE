import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  archiveLegacyLearningData, legacyArchiveCount, legacyMigrationInternals, type MigrationStage,
} from '../src/main/learn/legacy-migration'

const { verifyBySha256, manifestName, isUnsafeRelPath, archiveMatchesManifest } = legacyMigrationInternals

async function makeProfile(): Promise<string> { return mkdtemp(join(tmpdir(), 'ion-legacy-')) }
async function exists(path: string): Promise<boolean> { try { await stat(path); return true } catch { return false } }
async function sha(path: string): Promise<string> { return createHash('sha256').update(await readFile(path)).digest('hex') }
async function seedLegacy(userData: string): Promise<Record<string, string>> {
  await writeFile(join(userData, 'learning.json'), '{"categories":["c","python"],"topics":["pointers"]}')
  await mkdir(join(userData, 'learning-library', 'arrays'), { recursive: true })
  await writeFile(join(userData, 'learning-library', 'library.json'), '[{"id":"arrays"}]')
  await writeFile(join(userData, 'learning-library', 'arrays', 'manifest.json'), '{"id":"arrays"}')
  await mkdir(join(userData, 'practice', 'p1'), { recursive: true })
  await writeFile(join(userData, 'practice', 'p1', 'problem.json'), '{"id":"p1"}')
  return {
    'learning.json': await sha(join(userData, 'learning.json')),
    'learning-library/library.json': await sha(join(userData, 'learning-library', 'library.json')),
    'learning-library/arrays/manifest.json': await sha(join(userData, 'learning-library', 'arrays', 'manifest.json')),
    'practice/p1/problem.json': await sha(join(userData, 'practice', 'p1', 'problem.json')),
  }
}
async function assertArchived(archive: string, originals: Record<string, string>): Promise<void> {
  for (const [rel, hash] of Object.entries(originals)) {
    assert.ok(await exists(join(archive, rel)), `archive has ${rel}`)
    assert.equal(await sha(join(archive, rel)), hash, `archived ${rel} matches original bytes`)
  }
}
async function assertOriginalsPreserved(userData: string, originals: Record<string, string>): Promise<void> {
  for (const [rel, hash] of Object.entries(originals)) {
    assert.ok(await exists(join(userData, rel)), `original ${rel} preserved`)
    assert.equal(await sha(join(userData, rel)), hash, `original ${rel} unchanged`)
  }
}
const faultAt = (target: MigrationStage) => ({ onStage: (s: MigrationStage) => { if (s === target) throw new Error('fault@' + s) } })

test('non-destructive: verifies a SHA-256 copy and leaves every original in place', async (t) => {
  const userData = await makeProfile(); t.after(() => rm(userData, { recursive: true, force: true }))
  const originals = await seedLegacy(userData)
  const archive = await archiveLegacyLearningData(userData)
  assert.ok(archive)
  await assertArchived(archive!, originals)
  await assertOriginalsPreserved(userData, originals) // originals NOT deleted
  assert.equal(await exists(join(archive!, manifestName)), true)
  assert.equal(await legacyArchiveCount(userData), 1)
})

test('runs once; no legacy data drops a marker', async (t) => {
  const userData = await makeProfile(); t.after(() => rm(userData, { recursive: true, force: true }))
  await writeFile(join(userData, 'learning.json'), '{}')
  await archiveLegacyLearningData(userData)
  assert.equal(await archiveLegacyLearningData(userData), undefined)
  assert.equal(await legacyArchiveCount(userData), 1)

  const empty = await makeProfile(); t.after(() => rm(empty, { recursive: true, force: true }))
  assert.equal(await archiveLegacyLearningData(empty), undefined)
  assert.equal(await legacyArchiveCount(empty), 0)
})

test('SHA-256 verification rejects a same-size but different-content copy', async (t) => {
  const dir = await makeProfile(); t.after(() => rm(dir, { recursive: true, force: true }))
  await mkdir(join(dir, 'orig')); await mkdir(join(dir, 'copy'))
  await writeFile(join(dir, 'orig', 'f.json'), 'AAAA'); await writeFile(join(dir, 'copy', 'f.json'), 'BBBB')
  await assert.rejects(verifyBySha256(join(dir, 'orig'), join(dir, 'copy'), 'f'), /SHA-256 verification failed/)
})

test('rejects unsafe manifest paths (traversal, absolute, drive, NUL)', async (t) => {
  for (const bad of ['..', '../evil', 'a/../../b', '/abs/path', 'C:\\x', 'x\0y', '']) assert.equal(isUnsafeRelPath(bad), true, bad)
  for (const ok of ['learning.json', 'practice/p1/problem.json', 'a/b/c.json']) assert.equal(isUnsafeRelPath(ok), false, ok)
  const dir = await makeProfile(); t.after(() => rm(dir, { recursive: true, force: true }))
  await mkdir(join(dir, 'arch'))
  assert.equal(await archiveMatchesManifest(join(dir, 'arch'), { schema: 1, entries: ['../../etc'], files: {}, createdAt: '' } as any), false)
})

for (const stage of ['afterCopy', 'afterVerify'] as const) {
  test(`fault ${stage}: nothing promoted, originals intact, resumes to one archive`, async (t) => {
    const userData = await makeProfile(); t.after(() => rm(userData, { recursive: true, force: true }))
    const originals = await seedLegacy(userData)
    assert.equal(await archiveLegacyLearningData(userData, faultAt(stage)), undefined)
    assert.equal(await legacyArchiveCount(userData), 0)
    await assertOriginalsPreserved(userData, originals)
    const archive = await archiveLegacyLearningData(userData)
    assert.ok(archive)
    assert.equal(await legacyArchiveCount(userData), 1)
    await assertArchived(archive!, originals)
    await assertOriginalsPreserved(userData, originals)
  })
}

for (const stage of ['afterPromote', 'beforeMarker'] as const) {
  test(`fault ${stage}: archive promoted, resume records completion without a duplicate`, async (t) => {
    const userData = await makeProfile(); t.after(() => rm(userData, { recursive: true, force: true }))
    const originals = await seedLegacy(userData)
    assert.equal(await archiveLegacyLearningData(userData, faultAt(stage)), undefined)
    assert.equal(await legacyArchiveCount(userData), 1) // promoted
    await assertOriginalsPreserved(userData, originals)
    const archive = await archiveLegacyLearningData(userData) // resume
    assert.ok(archive)
    assert.equal(await legacyArchiveCount(userData), 1) // no duplicate
    await assertArchived(archive!, originals)
    await assertOriginalsPreserved(userData, originals)
    assert.equal(await archiveLegacyLearningData(userData), undefined) // marker now set
  })
}

test('a corrupted promoted archive is not trusted; a fresh verified archive is made from intact originals', async (t) => {
  const userData = await makeProfile(); t.after(() => rm(userData, { recursive: true, force: true }))
  const originals = await seedLegacy(userData)
  assert.equal(await archiveLegacyLearningData(userData, faultAt('beforeMarker')), undefined)
  const root = join(userData, 'legacy-learning-backup')
  const first = (await readdir(root)).find((n) => !n.startsWith('.'))!
  await writeFile(join(root, first, 'learning.json'), '{"tampered":true}') // break manifest match
  const archive = await archiveLegacyLearningData(userData)
  assert.ok(archive)
  assert.notEqual(archive, join(root, first))
  await assertArchived(archive!, originals)
  await assertOriginalsPreserved(userData, originals)
})
