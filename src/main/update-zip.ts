import { openPromise, type Entry, type ZipFile } from 'yauzl'
import { createWriteStream } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import { pipeline } from 'node:stream/promises'

/**
 * Safe extraction of an Ion update ZIP (the staged Windows "App" payload) into a
 * private staging directory. Every entry is validated before anything is written:
 * no path traversal (`..`), no absolute/drive paths, no backslashes, no symlinks
 * or special files, bounded per-entry and total size, bounded entry count, and a
 * second defense-in-depth check that the resolved path stays inside the staging
 * root. Extraction never touches the live installation — a separate step swaps the
 * validated staging tree in. All of this runs in Node, where it is unit-testable.
 */
export interface ExtractLimits {
  maxEntries: number
  maxEntryBytes: number
  maxTotalBytes: number
}

export const defaultExtractLimits: Readonly<ExtractLimits> = Object.freeze({
  maxEntries: 4000,
  maxEntryBytes: 300 * 1024 * 1024,
  maxTotalBytes: 600 * 1024 * 1024,
})

export interface ExtractResult { entries: number; bytes: number }

const unsafeSegment = /[\0\\/]/
const S_IFMT = 0o170000
const S_IFLNK = 0o120000
const S_IFREG = 0o100000
const S_IFDIR = 0o040000

/** Split and validate a ZIP entry name into safe relative path segments. */
export function safeEntrySegments(name: string): { segments: string[]; isDirectory: boolean } {
  if (typeof name !== 'string' || !name || name.length > 1024 || name.includes('\0')
    || name.includes('\\') || name.startsWith('/')) throw new Error('Unsafe archive entry path.')
  if (/^[A-Za-z]:/.test(name)) throw new Error('Absolute archive entry path rejected.')
  const isDirectory = name.endsWith('/')
  const segments = name.split('/').filter(part => part !== '')
  if (!segments.length) throw new Error('Empty archive entry path.')
  for (const part of segments) {
    if (part === '.' || part === '..') throw new Error('Path-traversal archive entry rejected.')
    if (unsafeSegment.test(part) || part === '' ) throw new Error('Unsafe archive entry segment.')
    if (part.length > 255) throw new Error('Archive entry segment too long.')
  }
  return { segments, isDirectory }
}

/** Reject symlinks and non-regular/non-directory entries using the stored unix mode. */
function rejectSpecial(entry: Entry): void {
  const mode = (entry.externalFileAttributes >>> 16) & 0xffff
  const type = mode & S_IFMT
  if (type === S_IFLNK) throw new Error('Symbolic-link archive entry rejected.')
  if (type && type !== S_IFREG && type !== S_IFDIR) throw new Error('Special archive entry rejected.')
}

function readEntry(zip: ZipFile): Promise<Entry | null> {
  return new Promise((resolveEntry, reject) => {
    const onEntry = (entry: Entry) => { cleanup(); resolveEntry(entry) }
    const onEnd = () => { cleanup(); resolveEntry(null) }
    const onError = (error: Error) => { cleanup(); reject(error) }
    const cleanup = () => { zip.removeListener('entry', onEntry); zip.removeListener('end', onEnd); zip.removeListener('error', onError) }
    zip.once('entry', onEntry); zip.once('end', onEnd); zip.once('error', onError)
    zip.readEntry()
  })
}

export async function extractUpdateZip(zipPath: string, destination: string,
  limits: ExtractLimits = defaultExtractLimits): Promise<ExtractResult> {
  const root = resolve(destination)
  const zip = await openPromise(zipPath, { lazyEntries: true, autoClose: false, strictFileNames: true, decodeStrings: true })
  let entries = 0
  let bytes = 0
  try {
    for (;;) {
      const entry = await readEntry(zip)
      if (!entry) break
      if (++entries > limits.maxEntries) throw new Error('The update archive has too many entries.')
      rejectSpecial(entry)
      const { segments, isDirectory } = safeEntrySegments(entry.fileName)
      const target = join(root, ...segments)
      const resolved = resolve(target)
      if (resolved !== root && !resolved.startsWith(root + sep)) throw new Error('Archive entry escapes the staging directory.')
      if (isDirectory) { await mkdir(resolved, { recursive: true }); continue }
      if (entry.uncompressedSize > limits.maxEntryBytes) throw new Error('An update archive entry exceeds its size limit.')
      bytes += entry.uncompressedSize
      if (bytes > limits.maxTotalBytes) throw new Error('The update archive exceeds its total size limit.')
      await mkdir(dirname(resolved), { recursive: true })
      const stream = await zip.openReadStreamPromise(entry)
      await pipeline(stream, createWriteStream(resolved, { mode: 0o644 }))
    }
    return { entries, bytes }
  } finally { zip.close() }
}
