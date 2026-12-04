import type { KeyObject } from 'node:crypto'
import { parseContentPublicKey } from './content-verify'

/**
 * Public key that Ion Learn content signatures are verified against. The matching
 * Ed25519 private key is held only by the maintainer (never in this repo) and is
 * used by scripts/learn-content/sign-manifest.mjs to sign the published manifest.
 *
 * To rotate: run `node scripts/learn-content/keygen.mjs`, keep the private key
 * offline, and paste the printed public key (SPKI base64) and key id here.
 *
 * Production key. The matching private key lives only at
 * ~/.ion-learn-signing/ion-learn-private.pem (0600, outside the repo) and is
 * used by scripts/learn-content/sign-manifest.mjs; it is never committed,
 * logged, uploaded or shipped.
 */
export const CONTENT_KEY_ID = 'ion-learn-202612'
export const CONTENT_PUBLIC_KEY_SPKI = 'MCowBQYDK2VwAyEAPInxYeS4EMAzgPBU0VdW9ZhRZ6pgCc2RDMGoy56PQAY='

let cached: KeyObject | undefined
export function contentPublicKey(): KeyObject {
  return cached ??= parseContentPublicKey(CONTENT_PUBLIC_KEY_SPKI)
}
