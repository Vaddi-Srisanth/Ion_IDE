import assert from 'node:assert/strict'
import { createWriteStream } from 'node:fs'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { ZipFile } from 'yazl'
import { extractUpdateZip, safeEntrySegments } from '../src/main/update-zip'

interface ZipEntry { name: string; content?: string; mode?: number }
function makeZip(path: string, entries: ZipEntry[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const zip = new ZipFile()
    zip.on('error', reject)
    for (const entry of entries) {
      zip.addBuffer(Buffer.from(entry.content ?? ''), entry.name, entry.mode ? { mode: entry.mode } : undefined)
    }
    zip.end()
    const out = createWriteStream(path)
    out.on('error', reject)
    out.on('close', () => resolve())
    zip.outputStream.pipe(out)
  })
}

test('safeEntrySegments accepts normal paths and rejects traversal / absolute / backslash / dot', () => {
  assert.deepEqual(safeEntrySegments('App/Ion IDE.exe'), { segments: ['App', 'Ion IDE.exe'], isDirectory: false })
  assert.deepEqual(safeEntrySegments('App/resources/'), { segments: ['App', 'resources'], isDirectory: true })
  for (const bad of ['../evil', 'App/../../evil', '/etc/passwd', 'C:\\Windows\\x', 'a\\b', '.', '', 'App/./x', 'App/../x']) {
    assert.throws(() => safeEntrySegments(bad), /archive entry|traversal|Absolute|Unsafe|Empty/i, `expected reject: ${bad}`)
  }
})

test('extractUpdateZip extracts a valid staged App tree into the staging root', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ion-zip-'))
  try {
    const zip = join(dir, 'app.zip')
    const dest = join(dir, 'stage')
    await makeZip(zip, [
      { name: 'App/Ion IDE.exe', content: 'MZ-fake-exe' },
      { name: 'App/resources/app.asar', content: 'asar-bytes' },
    ])
    const result = await extractUpdateZip(zip, dest)
    assert.equal(result.entries >= 2, true)
    assert.equal(await readFile(join(dest, 'App', 'Ion IDE.exe'), 'utf8'), 'MZ-fake-exe')
    assert.equal(await readFile(join(dest, 'App', 'resources', 'app.asar'), 'utf8'), 'asar-bytes')
    assert.equal((await stat(join(dest, 'App'))).isDirectory(), true)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('extractUpdateZip rejects a symlink entry', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ion-zip-'))
  try {
    const zip = join(dir, 'app.zip')
    await makeZip(zip, [{ name: 'App/link', content: '/etc/passwd', mode: 0o120777 }])
    await assert.rejects(extractUpdateZip(zip, join(dir, 'stage')), /Symbolic-link/i)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('extractUpdateZip enforces the entry-count limit', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ion-zip-'))
  try {
    const zip = join(dir, 'app.zip')
    await makeZip(zip, [{ name: 'App/a.txt', content: 'a' }, { name: 'App/b.txt', content: 'b' }, { name: 'App/c.txt', content: 'c' }])
    await assert.rejects(extractUpdateZip(zip, join(dir, 'stage'), { maxEntries: 2, maxEntryBytes: 1024, maxTotalBytes: 4096 }), /too many entries/i)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('extractUpdateZip enforces the per-entry size limit', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ion-zip-'))
  try {
    const zip = join(dir, 'app.zip')
    await makeZip(zip, [{ name: 'App/big.bin', content: 'x'.repeat(5000) }])
    await assert.rejects(extractUpdateZip(zip, join(dir, 'stage'), { maxEntries: 10, maxEntryBytes: 1000, maxTotalBytes: 100000 }), /exceeds its size limit/i)
  } finally { await rm(dir, { recursive: true, force: true }) }
})
