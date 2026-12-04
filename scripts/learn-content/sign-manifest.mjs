// Maintainer tool: build and sign the Ion Learn content manifest for publication
// to the ion-learn-content branch. Walks a content directory, records every
// file's size + SHA-256, assembles the catalog from courses/*.json, signs the
// canonical manifest with the Ed25519 private key, and writes manifest.json
// (the signed envelope the app fetches first).
//
//   node scripts/learn-content/sign-manifest.mjs <content-dir> <private-key.pem> <key-id> [content-version]
import { createHash, createPrivateKey, sign as signData } from 'node:crypto'
import { readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'

const [dir, keyFile, keyId, version = new Date().toISOString().slice(0, 10)] = process.argv.slice(2)
if (!dir || !keyFile || !keyId) {
  console.error('Usage: node scripts/learn-content/sign-manifest.mjs <content-dir> <private-key.pem> <key-id> [content-version]')
  process.exit(1)
}
const posix = (p) => p.split(sep).join('/')

async function walk(root, base = root, out = {}) {
  for (const entry of (await readdir(root, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith('.') || entry.name === 'manifest.json') continue
    const full = join(root, entry.name)
    if (entry.isDirectory()) await walk(full, base, out)
    else if (entry.isFile()) {
      const bytes = await readFile(full)
      out[posix(relative(base, full))] = { bytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') }
    }
  }
  return out
}

const files = await walk(dir)
const courseFiles = Object.keys(files).filter((p) => /^courses\/[a-z0-9-]+\.json$/.test(p)).sort()
const courses = []
for (const path of courseFiles) {
  const course = JSON.parse(await readFile(join(dir, path), 'utf8'))
  courses.push({ id: course.id, title: course.title, summary: course.summary, language: course.language, order: course.order ?? 0, prerequisites: course.prerequisites ?? [] })
}
courses.sort((a, b) => a.order - b.order)

const manifest = { schemaVersion: 1, contentVersion: version, keyId, catalog: { contentVersion: version, courses }, files }
const body = JSON.stringify(manifest)
const privateKey = createPrivateKey({ key: await readFile(keyFile), format: 'pem', type: 'pkcs8' })
const signature = signData(null, Buffer.from(body, 'utf8'), privateKey).toString('base64url')
await writeFile(join(dir, 'manifest.json'), JSON.stringify({ manifest: body, signature, keyId }, null, 2) + '\n')
console.log(`Signed manifest.json: ${courses.length} course(s), ${Object.keys(files).length} file(s), version ${version}.`)
