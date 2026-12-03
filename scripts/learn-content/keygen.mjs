// Maintainer tool: generate an Ed25519 key pair for signing Ion Learn content.
// The PRIVATE key stays offline with the maintainer and is never committed.
// Paste the printed public key + key id into src/main/learn/content-key.ts.
//
//   node scripts/learn-content/keygen.mjs <private-key-output.pem>
import { generateKeyPairSync } from 'node:crypto'
import { writeFile } from 'node:fs/promises'

const out = process.argv[2]
if (!out) { console.error('Usage: node scripts/learn-content/keygen.mjs <private-key-output.pem>'); process.exit(1) }
const { publicKey, privateKey } = generateKeyPairSync('ed25519')
await writeFile(out, privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600 })
const keyId = 'ion-learn-' + new Date().toISOString().slice(0, 10)
console.log('Wrote private key (keep offline, do NOT commit):', out)
console.log('\nPaste into src/main/learn/content-key.ts:')
console.log(`export const CONTENT_KEY_ID = '${keyId}'`)
console.log(`export const CONTENT_PUBLIC_KEY_SPKI = '${publicKey.export({ format: 'der', type: 'spki' }).toString('base64')}'`)
