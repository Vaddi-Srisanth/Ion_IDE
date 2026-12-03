import { mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * Ion 0.12.0 retires the bundled offline Learn/Practice system. Before the new
 * online Ion Learn starts, any learning/practice data a prior version wrote is
 * moved — never silently destroyed — into a one-time timestamped archive under
 * `userData/legacy-learning-backup/<timestamp>/`. A marker makes this run once.
 *
 * This module is intentionally self-contained: it depends on no learning or
 * practice code (all of which 0.12.0 removes) and only moves known paths.
 */

const backupRoot = 'legacy-learning-backup'
const marker = '.migrated'
/** Known legacy user-data entries written by the 0.x offline Learn/Practice system. */
const legacyEntries = ['learning.json', 'learning-library', 'practice'] as const

async function pathExists(path: string): Promise<boolean> {
  try { await stat(path); return true } catch { return false }
}

/**
 * Archive legacy Learn/Practice data once. Returns the archive folder when it
 * moved anything, otherwise undefined. Never throws: a migration failure must
 * not block the editor from starting.
 */
export async function archiveLegacyLearningData(userData: string): Promise<string | undefined> {
  try {
    const root = join(userData, backupRoot)
    // Already migrated on a previous launch.
    if (await pathExists(join(root, marker))) return undefined

    const present: string[] = []
    for (const entry of legacyEntries) {
      if (await pathExists(join(userData, entry))) present.push(entry)
    }

    await mkdir(root, { recursive: true, mode: 0o700 })

    if (present.length === 0) {
      // Nothing to preserve; still drop the marker so we never re-scan.
      await writeFile(join(root, marker), new Date().toISOString() + ' (no legacy data)\n')
      return undefined
    }

    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const archive = join(root, stamp)
    await mkdir(archive, { recursive: true, mode: 0o700 })

    const moved: string[] = []
    for (const entry of present) {
      const from = join(userData, entry)
      const to = join(archive, entry)
      try {
        await rename(from, to)
        moved.push(entry)
      } catch {
        // Cross-device or locked: fall back to leaving the original in place
        // rather than risk a partial/destructive move.
      }
    }

    await writeFile(join(archive, 'README.txt'),
      `Ion IDE 0.12.0 retired the offline Learn/Practice system.\n` +
      `These files are your previous local learning/practice data, preserved here:\n` +
      moved.map((m) => `  - ${m}\n`).join('') +
      `\nThey are no longer used by Ion. You may keep or delete this folder.\n`)
    await writeFile(join(root, marker), new Date().toISOString() + `\narchived: ${moved.join(', ')}\n`)
    return archive
  } catch {
    return undefined
  }
}

/** Test/support helper: how many timestamped archives exist. */
export async function legacyArchiveCount(userData: string): Promise<number> {
  try {
    const entries = await readdir(join(userData, backupRoot), { withFileTypes: true })
    return entries.filter((e) => e.isDirectory()).length
  } catch {
    return 0
  }
}

export const legacyMigrationInternals = { backupRoot, marker, legacyEntries, rmArchive: rm }
