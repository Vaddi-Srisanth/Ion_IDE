import { cp, mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'

/**
 * Ion 0.12.0 retires the bundled offline Learn/Practice system. Before the new
 * online Ion Learn starts, any learning/practice data a prior version wrote is
 * preserved — never silently destroyed — in a one-time timestamped archive
 * under `userData/legacy-learning-backup/<timestamp>/`.
 *
 * Hardening guarantees:
 * - **Backup verified before originals are removed.** Each entry is copied,
 *   then the copy is verified (same relative file set and byte sizes) before
 *   the original is deleted. A copy/verify failure deletes nothing.
 * - **Interrupt-safe & resumable.** Originals are only removed after the whole
 *   archive is promoted; a crash mid-run leaves originals in place, and the
 *   next launch cleans the partial staging and retries.
 * - **Disk-space safe.** On ENOSPC (or any copy error) nothing is deleted.
 * - **Idempotent.** A completion marker makes this run exactly once.
 * - **Downgrade-safe.** It only ever moves data into the archive; a later 0.11.x
 *   simply finds no learning data and starts fresh (data remains in the archive).
 *
 * Self-contained by design: depends on no learning/practice code (all removed
 * in 0.12.0) and touches only known legacy paths.
 */

const backupRoot = 'legacy-learning-backup'
const marker = '.migrated'
const staging = '.in-progress'
/** Known legacy user-data entries written by the 0.x offline Learn/Practice system. */
const legacyEntries = ['learning.json', 'learning-library', 'practice'] as const

async function pathExists(path: string): Promise<boolean> {
  try { await stat(path); return true } catch { return false }
}

/** Relative path -> byte size for every file under `root` (root may be a file). */
async function fileSizes(root: string, base = root, out = new Map<string, number>()): Promise<Map<string, number>> {
  const info = await stat(root)
  if (info.isFile()) {
    out.set(relative(base, root) || '.', info.size)
    return out
  }
  if (info.isDirectory()) {
    for (const entry of await readdir(root)) await fileSizes(join(root, entry), base, out)
  }
  return out
}

/** Throws unless `copy` contains exactly the same files and byte sizes as `original`. */
async function verifyCopy(original: string, copy: string): Promise<void> {
  const [a, b] = await Promise.all([fileSizes(original), fileSizes(copy)])
  if (a.size !== b.size) throw new Error(`Backup file count mismatch for ${original} (${a.size} vs ${b.size}).`)
  for (const [path, size] of a) {
    if (b.get(path) !== size) throw new Error(`Backup size mismatch for ${path} under ${original}.`)
  }
}

/**
 * Archive legacy Learn/Practice data once. Returns the archive folder when it
 * moved anything, otherwise undefined. Never throws: a migration failure must
 * not block the editor from starting, and must never delete unverified data.
 */
export async function archiveLegacyLearningData(userData: string): Promise<string | undefined> {
  try {
    const root = join(userData, backupRoot)
    if (await pathExists(join(root, marker))) return undefined // already completed

    const present: string[] = []
    for (const entry of legacyEntries) {
      if (await pathExists(join(userData, entry))) present.push(entry)
    }

    await mkdir(root, { recursive: true, mode: 0o700 })

    if (present.length === 0) {
      await writeFile(join(root, marker), new Date().toISOString() + ' (no legacy data)\n')
      return undefined
    }

    // Clean any partial staging left by an interrupted prior run. Safe because
    // originals are never deleted before the archive is promoted + marked.
    const stagingDir = join(root, staging)
    await rm(stagingDir, { recursive: true, force: true })
    await mkdir(stagingDir, { recursive: true, mode: 0o700 })

    // 1. Copy every present entry into staging (originals untouched).
    for (const entry of present) {
      await cp(join(userData, entry), join(stagingDir, entry), { recursive: true, force: true, errorOnExist: false })
    }
    // 2. Verify each copy matches its original before anything is removed.
    for (const entry of present) {
      await verifyCopy(join(userData, entry), join(stagingDir, entry))
    }
    // 3. Promote staging to a timestamped archive (single rename).
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const archive = join(root, stamp)
    await writeFile(join(stagingDir, 'README.txt'),
      `Ion IDE 0.12.0 retired the offline Learn/Practice system.\n` +
      `These files are your previous local learning/practice data, preserved here:\n` +
      present.map((m) => `  - ${m}\n`).join('') +
      `\nThey are no longer used by Ion. You may keep or delete this folder.\n`)
    await rename(stagingDir, archive)

    // 4. Backup verified and promoted — now remove the originals.
    for (const entry of present) {
      await rm(join(userData, entry), { recursive: true, force: true })
    }
    await writeFile(join(root, marker), new Date().toISOString() + `\narchived: ${present.join(', ')}\n`)
    return archive
  } catch {
    // Leave originals intact; the partial staging is cleaned on the next launch.
    return undefined
  }
}

/** Test/support helper: how many timestamped archives exist. */
export async function legacyArchiveCount(userData: string): Promise<number> {
  try {
    const entries = await readdir(join(userData, backupRoot), { withFileTypes: true })
    return entries.filter((e) => e.isDirectory() && e.name !== staging).length
  } catch {
    return 0
  }
}

export const legacyMigrationInternals = { backupRoot, marker, staging, legacyEntries, verifyCopy, fileSizes }
