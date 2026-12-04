import { opendir } from 'node:fs/promises'
import { join, posix, win32 } from 'node:path'
import type { BackupCategory } from '../../shared/backup'
import { validateBackupPreferences } from '../preferences'
import { validateEditorSnapshot } from '../editor-session'
import { validateSavedProject } from '../projects/repository'
import { testId, validateStoredTests, maxTestRecordBytes } from '../test-explorer/model'
import { RecoveryStore } from '../recovery'
import { ThemeStore } from '../themes'
import { limits, categoryRoots, plain, portablePath } from './format'
import { aborted, checkedPath, directory, exists, fingerprint, within, readValue } from './safe-fs'

const KiB = 1024, uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
export interface ProfileFile { name: string; category: BackupCategory; limit: number }
export function inertPath(value: unknown): string | null {
  if (value === null) return null
  if (typeof value !== 'string' || value.length > 4096 || /[\x00-\x1f]/.test(value)
    || !(posix.isAbsolute(value) || win32.isAbsolute(value))) throw new Error('Invalid stored location.')
  return value
}
async function children(root: string, name: string): Promise<string[]> {
  if (!await exists(join(root, name))) return []
  await directory(join(root, name))
  const result: string[] = []
  for await (const entry of await opendir(join(root, name))) {
    if (result.length >= limits.files) throw new Error('Too many profile records.')
    result.push(entry.name)
  }
  return result.sort()
}
// Only authoritative records are eligible. Caches, temporary files, credentials,
// trust databases and unreferenced practice files never enter the snapshot.
export async function profileFiles(root: string, categories: readonly BackupCategory[], signal?: AbortSignal): Promise<ProfileFile[]> {
  const result: ProfileFile[] = []
  const add = async (category: BackupCategory, name: string, limit: number, required = false) => {
    aborted(signal); portablePath(name)
    if (!await exists(join(root, name))) { if (required) throw new Error('Required profile record is missing: ' + name); return }
    await fingerprint(root, name, limit, signal)
    result.push({ name, category, limit })
    if (result.length > limits.files) throw new Error('Too many backup records.')
  }
  for (const category of categories) {
    const name = categoryRoots[category]
    if (category === 'preferences') {
      await add(category, name, 64 * KiB)
      if (await exists(join(root, name))) validateBackupPreferences(await readValue(root, name, 64 * KiB))
    } else if (category === 'session') {
      await add(category, name, 1024 * KiB)
      if (await exists(join(root, name))) {
        const data = plain(await readValue(root, name, 1024 * KiB))
        if (data.version !== 1) throw new Error('Unsupported editor session version.')
        validateEditorSnapshot(data, inertPath)
      }
    } else if (category === 'projects') {
      const records = (await children(root, name)).filter(n => /^[a-f0-9]{64}\.json$/.test(n))
      if (records.length > 512) throw new Error('Too many project records.')
      for (const file of records) {
        await add(category, name + '/' + file, 512 * KiB)
        validateSavedProject(await readValue(root, name + '/' + file, 512 * KiB))
      }
    } else if (category === 'tests') {
      const records = (await children(root, name)).filter(n => /^[a-f0-9]{64}\.json$/.test(n))
      if (records.length > 512) throw new Error('Too many Test Explorer records.')
      for (const file of records) {
        await add(category, name + '/' + file, maxTestRecordBytes)
        const record = validateStoredTests(await readValue(root, name + '/' + file, maxTestRecordBytes))
        if (file !== testId(record.snapshot.root) + '.json') throw new Error('Test history belongs to a different workspace identity.')
      }
    } else if (category === 'recovery') {
      const records = (await children(root, name)).filter(n => uuid.test(n.replace(/\.draft$/, '')) && n.endsWith('.draft'))
      if (records.length > 64) throw new Error('Recovery storage exceeds 64 drafts.')
      const store = new RecoveryStore(join(root, name))
      for (const file of records) {
        await add(category, name + '/' + file, 16 * 1024 * KiB + 32 * KiB + 8)
        await store.inspect(file.slice(0, -6), true)
        await store.read(file.slice(0, -6), true)
      }
    } else if (category === 'themes') {
      if (!await exists(join(root, name, 'registry.json'))) continue
      await add(category, name + '/registry.json', 512 * KiB)
      const store = new ThemeStore(root, ''), themes = (await store.list()).filter(t => t.source === 'custom')
      for (const theme of themes) {
        await add(category, name + '/' + theme.id + '.json', 8 * KiB, true)
        await store.load(theme.id)
      }
    }
  }
  // A session must not claim to recover a missing draft when recovery is included.
  if (categories.includes('session') && categories.includes('recovery') && await exists(join(root, 'editor-session.json'))) {
    const data = validateEditorSnapshot(await readValue(root, 'editor-session.json', 1024 * KiB), inertPath)
    for (const tab of data.tabs) if (tab.draftId && !result.some(f => f.name === 'recovery/' + tab.draftId + '.draft')) throw new Error('Editor session references a missing recovery draft.')
  }
  return result.sort((a, b) => a.name.localeCompare(b.name))
}

const excludedDirectories = new Set(['.git', 'node_modules', 'vendor', '.venv', 'venv', 'env', '__pycache__', '.cache', '.next', '.gradle', '.idea', 'build', 'dist', 'out', 'target', 'bin', 'obj', 'coverage'])
const secret = /^(?:\.env(?:\..*)?|\.npmrc|\.pypirc|\.netrc|\.git-credentials|credentials(?:\..*)?|secrets?(?:\..*)?|id_(?:rsa|ed25519|ecdsa)(?:\..*)?|.*\.(?:pem|key|p12|pfx|keystore))$/i
export function workspaceExclusion(name: string, isDirectory: boolean): string | undefined {
  if (isDirectory && excludedDirectories.has(name.toLowerCase())) return 'Dependency, build, cache or repository directory'
  if (secret.test(name)) return 'Credential or environment-secret filename'
  return undefined
}
export async function workspaceFiles(root: string, exclude: (name: string, reason: string) => void, signal?: AbortSignal, forbidden: string[] = []) {
  await directory(root); const files: Array<{ name: string; bytes: number; sha256: string }> = []; let visits = 0
  async function walk(folder: string, prefix: string, depth: number) {
    if (depth > limits.depth) throw new Error('Workspace exceeds the 32-level depth limit.')
    for await (const entry of await opendir(folder)) {
      aborted(signal); if (++visits > limits.visits) throw new Error('Workspace exceeds the inspection limit. Choose a smaller folder.')
      const name = prefix + entry.name
      let reason = forbidden.some(path => within(path, join(root, name))) ? 'Active Ion profile and private staging' : workspaceExclusion(entry.name, entry.isDirectory())
      if (entry.isSymbolicLink() || (!entry.isFile() && !entry.isDirectory())) reason = 'Filesystem link or special file'
      try { portablePath(name) } catch { reason = 'Non-portable filename' }
      if (reason) { exclude(name, reason); continue }
      if (entry.isDirectory()) { await directory(join(root, name)); await walk(join(root, name), name + '/', depth + 1) }
      else {
        const path = await checkedPath(root, name)
        const { lstat } = await import('node:fs/promises')
        const info = await lstat(path)
        if (info.nlink !== 1) { exclude(name, 'Filesystem hard link'); continue }
        if (info.size > limits.fileBytes) { exclude(name, 'Larger than the 128 MiB payload limit'); continue }
        const item = await fingerprint(root, name, limits.fileBytes, signal)
        files.push({ name, bytes: item.bytes, sha256: item.sha256 })
        if (files.length > limits.files) throw new Error('Too many working files.')
      }
    }
  }
  await walk(root, '', 0)
  return files.sort((a, b) => a.name.localeCompare(b.name))
}
