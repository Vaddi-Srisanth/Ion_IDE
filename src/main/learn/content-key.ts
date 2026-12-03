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
 * NOTE: the value below is a placeholder development key generated during Phase 2
 * scaffolding; it must be replaced with the maintainer's production public key
 * before the content branch is published and trusted by shipped builds.
 */
export const CONTENT_KEY_ID = 'ion-learn-dev-1'
export const CONTENT_PUBLIC_KEY_SPKI = 'MCowBQYDK2VwAyEAQSx0YC+NyGShLm+HdWrLid4CYrjYF+X+NtBvOi3rXWc='

let cached: KeyObject | undefined
export function contentPublicKey(): KeyObject {
  return cached ??= parseContentPublicKey(CONTENT_PUBLIC_KEY_SPKI)
}
