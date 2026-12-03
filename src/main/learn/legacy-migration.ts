import { createHash } from 'node:crypto'
import { cp, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'

/**
 * Ion 0.12.0 retires the bundled offline Learn/Practice system. Before the new
 * online Ion Learn starts, any learning/practice data a prior version wrote is
 * preserved — never silently destroyed — in a one-time timestamped archive
 * under `userData/legacy-learning-backup/<timestamp>/`.
 *
 * Guarantees:
 * - **Content-verified backup.** Each archived file is compared to its original
 *   by **SHA-256** (not just name/size) before any original is deleted.
 * - **Deterministic, non-fragmenting recovery.** A promoted archive carries a
 *   `manifest.json` of per-file SHA-256s. If a prior run was interrupted after
 *   promotion but before the originals were removed / the marker was written,
 *   the next launch re-verifies that single archive against its manifest and
 *   *completes* it (idempotent deletion + marker) — it never makes a second
 *   or fragmented backup.
 * - **Interrupt-safe at every stage.** Originals are removed only after a
 *   verified archive exists; a crash mid-copy/verify leaves originals intact
 *   and the unverified staging is discarded next launch; a crash mid-deletion
 *   is completed from the verified archive.
 * - **Disk-space safe** (copy before any deletion), **idempotent** (completion
 *   marker), **downgrade-safe** (only ever moves data into the archive).
 *
 * Self-contained by design: depends on no learning/practice code (all removed
 * in 0.12.0) and touches only known legacy paths.
 */

const backupRoot = 'legacy-learning-backup'
const marker = '.migrated'
const staging = '.in-progress'
const manifestName = 'manifest.json'
const readmeName = 'README.txt'
/** Known legacy user-data entries written by the 0.x offline Learn/Practice system. */
const legacyEntries = ['learning.json', 'learning-library', 'practice'] as const

/** Stage checkpoints, exposed only so tests can inject a fault (a thrown error) at each point. */
export type MigrationStage = 'afterCopy' | 'afterVerify' | 'afterPromote' | 'beforeMarker' | `afterDelete:${string}`
export interface MigrationHooks { onStage?: (stage: MigrationStage) => void | Promise<void> }

interface FileHash { sha256: string; bytes: number }
interface Manifest { schema: 1; entries: string[]; files: Record<string, FileHash>; createdAt: string }

async function pathExists(path: string): Promise<boolean> {
  try { await stat(path); return true } catch { return false }
}

function posix(relativePath: string): string {
  return relativePath.split(sep).join('/')
}

async function sha256(path: string): Promise<FileHash> {
  const data = await readFile(path)
  return { sha256: createHash('sha256').update(data).digest('hex'), bytes: data.byteLength }
}

/** SHA-256 of every file under `root` (root may itself be a file), keyed by posix relative path. */
async function hashTree(root: string, base = root, out: Record<string, FileHash> = {}): Promise<Record<string, FileHash>> {
  const info = await stat(root)
  if (info.isFile()) {
    out[posix(relative(base, root)) || '.'] = await sha256(root)
    return out
  }
  if (info.isDirectory()) {
    for (const entry of (await readdir(root)).sort()) await hashTree(join(root, entry), base, out)
  }
  return out
}

function sameHashes(expected: Record<string, FileHash>, actual: Record<string, FileHash>): boolean {
  const keys = Object.keys(expected)
  if (keys.length !== Object.keys(actual).length) return false
  return keys.every((k) => actual[k] && actual[k].sha256 === expected[k].sha256 && actual[k].bytes === expected[k].bytes)
}

/** Throws unless `copyRoot` is byte-for-byte (SHA-256) identical to `originalRoot`. */
async function verifyBySha256(originalRoot: string, copyRoot: string, label: string): Promise<Record<string, FileHash>> {
  const expected = await hashTree(originalRoot)
  const actual = await hashTree(copyRoot)
  if (!sameHashes(expected, actual)) throw new Error(`Backup SHA-256 verification failed for ${label}.`)
  return actual
}

/** Hash each archived top-level entry and confirm it matches the archive's own manifest. */
async function archiveMatchesManifest(archive: string, manifest: Manifest): Promise<boolean> {
  try {
    const actual: Record<string, FileHash> = {}
    for (const entry of manifest.entries) {
      if (!(await pathExists(join(archive, entry)))) return false
      await hashTree(join(archive, entry), archive, actual)
    }
    return sameHashes(manifest.files, actual)
  } catch { return false }
}

/** Find a promoted archive whose contents still match its manifest (an interrupted-after-promotion run). */
async function findVerifiedArchive(root: string): Promise<{ path: string; manifest: Manifest } | undefined> {
  let best: { path: string; manifest: Manifest; name: string } | undefined
  let dirs: string[]
  try { dirs = (await readdir(root, { withFileTypes: true })).filter((e) => e.isDirectory() && e.name !== staging).map((e) => e.name) }
  catch { return undefined }
  for (const name of dirs.sort()) {
    const path = join(root, name)
    try {
      const manifest = JSON.parse(await readFile(join(path, manifestName), 'utf8')) as Manifest
      if (manifest?.schema !== 1 || !Array.isArray(manifest.entries) || !manifest.files) continue
      if (!(await archiveMatchesManifest(path, manifest))) continue
      if (!best || name > best.name) best = { path, manifest, name } // newest verified archive
    } catch { /* not a valid/complete archive */ }
  }
  return best && { path: best.path, manifest: best.manifest }
}

async function writeMarker(root: string, note: string): Promise<void> {
  await writeFile(join(root, marker), new Date().toISOString() + '\n' + note + '\n')
}

/** Complete a promoted+verified archive: remove any originals it preserves, then mark done. Idempotent. */
async function finishFromArchive(userData: string, root: string, manifest: Manifest, stage: (s: MigrationStage) => Promise<void>): Promise<void> {
  for (const entry of manifest.entries) {
    await rm(join(userData, entry), { recursive: true, force: true })
    await stage(`afterDelete:${entry}`)
  }
  await stage('beforeMarker')
  await writeMarker(root, `resumed; archived: ${manifest.entries.join(', ')}`)
}

/**
 * Archive legacy Learn/Practice data once. Returns the archive folder when it
 * preserved anything, otherwise undefined. Never throws: a migration failure
 * must not block the editor, and must never delete unverified data.
 * `hooks.onStage` exists only for fault-injection tests.
 */
export async function archiveLegacyLearningData(userData: string, hooks: MigrationHooks = {}): Promise<string | undefined> {
  const stage = async (s: MigrationStage) => { if (hooks.onStage) await hooks.onStage(s) }
  try {
    const root = join(userData, backupRoot)
    if (await pathExists(join(root, marker))) return undefined // already completed
    await mkdir(root, { recursive: true, mode: 0o700 })
    // Discard any unverified staging from an interrupted copy/verify phase.
    await rm(join(root, staging), { recursive: true, force: true })

    // Deterministic resume: a prior run promoted a verified archive but did not
    // finish. Complete that one archive instead of creating a redundant backup.
    const resumable = await findVerifiedArchive(root)
    if (resumable) {
      await finishFromArchive(userData, root, resumable.manifest, stage)
      return resumable.path
    }

    const present = [] as string[]
    for (const entry of legacyEntries) if (await pathExists(join(userData, entry))) present.push(entry)
    if (present.length === 0) {
      await writeMarker(root, '(no legacy data)')
      return undefined
    }

    const stagingDir = join(root, staging)
    await mkdir(stagingDir, { recursive: true, mode: 0o700 })
    // 1. Copy originals into staging (originals untouched).
    for (const entry of present) {
      await cp(join(userData, entry), join(stagingDir, entry), { recursive: true, force: true, errorOnExist: false })
    }
    await stage('afterCopy')
    // 2. Verify each copy against its original by SHA-256; record hashes for the manifest.
    const files: Record<string, FileHash> = {}
    for (const entry of present) {
      const verified = await verifyBySha256(join(userData, entry), join(stagingDir, entry), entry)
      for (const [name, hash] of Object.entries(verified)) files[name === '.' ? entry : posix(join(entry, name))] = hash
    }
    await stage('afterVerify')
    // 3. Write the manifest + README into staging so a promoted archive is self-describing and re-verifiable.
    const manifest: Manifest = { schema: 1, entries: present, files, createdAt: new Date().toISOString() }
    await writeFile(join(stagingDir, manifestName), JSON.stringify(manifest, null, 2))
    await writeFile(join(stagingDir, readmeName),
      `Ion IDE 0.12.0 retired the offline Learn/Practice system.\n` +
      `These files are your previous local learning/practice data, preserved here:\n` +
      present.map((m) => `  - ${m}\n`).join('') +
      `\nThey are no longer used by Ion. You may keep or delete this folder.\n`)
    // 4. Promote staging to a timestamped archive (single rename).
    const archive = join(root, new Date().toISOString().replace(/[:.]/g, '-'))
    await rename(stagingDir, archive)
    await stage('afterPromote')
    // 5. Backup verified + promoted — now remove originals, then mark done.
    for (const entry of present) {
      await rm(join(userData, entry), { recursive: true, force: true })
      await stage(`afterDelete:${entry}`)
    }
    await stage('beforeMarker')
    await writeMarker(root, `archived: ${present.join(', ')}`)
    return archive
  } catch {
    // Leave originals intact (or recoverable from the verified archive). The
    // next launch discards unverified staging and/or completes a verified one.
    return undefined
  }
}

/** Test/support helper: how many timestamped archives exist (excludes staging). */
export async function legacyArchiveCount(userData: string): Promise<number> {
  try {
    const entries = await readdir(join(userData, backupRoot), { withFileTypes: true })
    return entries.filter((e) => e.isDirectory() && e.name !== staging).length
  } catch { return 0 }
}

export const legacyMigrationInternals = { backupRoot, marker, staging, manifestName, legacyEntries, hashTree, verifyBySha256, findVerifiedArchive }
