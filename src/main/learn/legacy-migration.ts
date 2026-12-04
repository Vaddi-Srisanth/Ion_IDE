import { createHash } from 'node:crypto'
import { cp, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'

/**
 * Ion 0.12.0 retires the bundled offline Learn/Practice system. The new app
 * removes and ignores that subsystem entirely; this module only makes a safe,
 * verified *copy* of any prior learning/practice data so the user keeps it.
 *
 * Non-destructive by design:
 * - Copies known legacy entries into a one-time timestamped archive under
 *   `userData/legacy-learning-backup/<timestamp>/` and verifies every file by
 *   **SHA-256** against its original. It **never deletes the originals** — the
 *   new app simply no longer reads them.
 * - Idempotent: a completion marker makes it run once. A run interrupted before
 *   the marker discards unverified staging and, if an earlier run already
 *   promoted a verified archive, just records completion (no duplicate backup).
 * - Safe: manifest entries/paths are validated; traversal/absolute paths are
 *   rejected, so a tampered manifest can never direct reads outside the archive.
 *
 * Self-contained: depends on no learning/practice code (all removed in 0.12.0).
 */

const backupRoot = 'legacy-learning-backup'
const marker = '.migrated'
const staging = '.in-progress'
const manifestName = 'manifest.json'
const readmeName = 'README.txt'
/** Known legacy user-data entries written by the 0.x offline Learn/Practice system. */
const legacyEntries = ['learning.json', 'learning-library', 'practice'] as const

/** Stage checkpoints, exposed only so tests can inject a fault (a thrown error) at each point. */
export type MigrationStage = 'afterCopy' | 'afterVerify' | 'afterPromote' | 'beforeMarker'
export interface MigrationHooks { onStage?: (stage: MigrationStage) => void | Promise<void> }

interface FileHash { sha256: string; bytes: number }
interface Manifest { schema: 1; entries: string[]; files: Record<string, FileHash>; createdAt: string }

/** Reject absolute paths, drive letters, NUL, and any `..` traversal segment. */
function isUnsafeRelPath(path: string): boolean {
  return !path || path.startsWith('/') || path.startsWith('\\') || path.includes('\0')
    || /^[a-zA-Z]:/.test(path) || path.split(/[\\/]/).some((seg) => seg === '..')
}
function assertSafeRelPath(path: string, context: string): void {
  if (isUnsafeRelPath(path)) throw new Error(`Unsafe path rejected in ${context}: ${path}`)
}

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
  if (info.isFile()) { out[posix(relative(base, root)) || '.'] = await sha256(root); return out }
  if (info.isDirectory()) for (const entry of (await readdir(root)).sort()) await hashTree(join(root, entry), base, out)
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

/** True when a promoted archive still matches its own manifest (and the manifest is well-formed and safe). */
async function archiveMatchesManifest(archive: string, manifest: Manifest): Promise<boolean> {
  try {
    if (manifest?.schema !== 1 || !Array.isArray(manifest.entries) || !manifest.files) return false
    for (const entry of manifest.entries) assertSafeRelPath(entry, 'manifest entry')
    for (const key of Object.keys(manifest.files)) assertSafeRelPath(key, 'manifest file')
    const actual: Record<string, FileHash> = {}
    for (const entry of manifest.entries) {
      if (!(await pathExists(join(archive, entry)))) return false
      await hashTree(join(archive, entry), archive, actual)
    }
    return sameHashes(manifest.files, actual)
  } catch { return false }
}

/** Find a promoted archive whose contents still match its manifest (an interrupted-before-marker run). */
async function findVerifiedArchive(root: string): Promise<string | undefined> {
  let names: string[]
  try { names = (await readdir(root, { withFileTypes: true })).filter((e) => e.isDirectory() && e.name !== staging).map((e) => e.name) }
  catch { return undefined }
  let best: string | undefined
  for (const name of names.sort()) {
    const path = join(root, name)
    try {
      const manifest = JSON.parse(await readFile(join(path, manifestName), 'utf8')) as Manifest
      if (await archiveMatchesManifest(path, manifest)) best = !best || name > best ? name : best // newest verified
    } catch { /* not a valid archive */ }
  }
  return best && join(root, best)
}

async function writeMarker(root: string, note: string): Promise<void> {
  await writeFile(join(root, marker), new Date().toISOString() + '\n' + note + '\n')
}

/**
 * Archive legacy Learn/Practice data once, without deleting the originals.
 * Returns the archive folder when it preserved anything, otherwise undefined.
 * Never throws. `hooks.onStage` exists only for fault-injection tests.
 */
export async function archiveLegacyLearningData(userData: string, hooks: MigrationHooks = {}): Promise<string | undefined> {
  const stage = async (s: MigrationStage) => { if (hooks.onStage) await hooks.onStage(s) }
  try {
    const root = join(userData, backupRoot)
    if (await pathExists(join(root, marker))) return undefined // already completed
    await mkdir(root, { recursive: true, mode: 0o700 })
    await rm(join(root, staging), { recursive: true, force: true }) // discard unverified staging

    // A prior run already promoted a verified archive but was interrupted before
    // the marker. Record completion against that archive — no duplicate backup.
    const existing = await findVerifiedArchive(root)
    if (existing) { await stage('beforeMarker'); await writeMarker(root, `resumed: ${existing}`); return existing }

    const present = [] as string[]
    for (const entry of legacyEntries) {
      assertSafeRelPath(entry, 'legacy entry')
      if (await pathExists(join(userData, entry))) present.push(entry)
    }
    if (present.length === 0) { await writeMarker(root, '(no legacy data)'); return undefined }

    const stagingDir = join(root, staging)
    await mkdir(stagingDir, { recursive: true, mode: 0o700 })
    // 1. Copy originals into staging (originals are never modified or removed).
    for (const entry of present) await cp(join(userData, entry), join(stagingDir, entry), { recursive: true, force: true })
    await stage('afterCopy')
    // 2. Verify each copy against its original by SHA-256; collect hashes for the manifest.
    const files: Record<string, FileHash> = {}
    for (const entry of present) {
      const verified = await verifyBySha256(join(userData, entry), join(stagingDir, entry), entry)
      for (const [name, hash] of Object.entries(verified)) files[name === '.' ? entry : posix(join(entry, name))] = hash
    }
    await stage('afterVerify')
    // 3. Self-describing, re-verifiable manifest + README.
    const manifest: Manifest = { schema: 1, entries: present, files, createdAt: new Date().toISOString() }
    await writeFile(join(stagingDir, manifestName), JSON.stringify(manifest, null, 2))
    await writeFile(join(stagingDir, readmeName),
      `Ion IDE 0.12.0 retired the offline Learn/Practice system and no longer reads this data.\n` +
      `This is a verified copy of your previous local learning/practice data:\n` +
      present.map((m) => `  - ${m}\n`).join('') +
      `\nYour original files were left untouched in the Ion profile; you may keep or delete either copy.\n`)
    // 4. Promote staging to a timestamped archive (single rename), then record completion.
    const archive = join(root, new Date().toISOString().replace(/[:.]/g, '-'))
    await rename(stagingDir, archive)
    await stage('afterPromote')
    await stage('beforeMarker')
    await writeMarker(root, `archived (originals preserved): ${present.join(', ')}`)
    return archive
  } catch {
    return undefined // originals are always intact; unverified staging is discarded next launch
  }
}

/** Test/support helper: how many timestamped archives exist (excludes staging). */
export async function legacyArchiveCount(userData: string): Promise<number> {
  try {
    const entries = await readdir(join(userData, backupRoot), { withFileTypes: true })
    return entries.filter((e) => e.isDirectory() && e.name !== staging).length
  } catch { return 0 }
}

export const legacyMigrationInternals = { backupRoot, marker, staging, manifestName, legacyEntries, hashTree, verifyBySha256, findVerifiedArchive, isUnsafeRelPath, archiveMatchesManifest }
