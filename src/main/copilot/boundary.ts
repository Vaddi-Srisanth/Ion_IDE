import { isAbsolute } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { CopilotContextFile, CopilotContextReference, CopilotDocument, CopilotPosition, CopilotSourceDocument } from '../../shared/copilot'
import { readStableBytes, revision, type WorkspaceFiles } from '../files'

const documentLimit = 256 * 1024
const contextFileLimit = 3
const contextInputLimit = 16 * 1024
const sourceDecoder = new TextDecoder('utf-8', { fatal: true })
const languagePattern = /^[A-Za-z0-9_+.-]{1,64}$/
const sensitivePath = /(?:^|\/)\.env(?:\.|$)|\.(?:pem|key|p12|pfx|keystore|crt)$|(?:^|\/)(?:secrets?|credentials?|id_rsa|id_ed25519)(?:[._/-]|$)|(?:^|\/)\.(?:git|npmrc|pypirc|netrc|aws|ssh|gnupg)(?:\/|$)/i
const recognizableCredential = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----|\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[A-Z0-9]{16}|sk-(?:proj-)?[A-Za-z0-9_-]{20,})\b/

export function isSensitiveCopilotPath(path: string): boolean {
  return sensitivePath.test(path.replace(/\\/g, '/'))
}

export function containsRecognizableCredential(text: string): boolean {
  return recognizableCredential.test(text)
}

export function copilotFileUrl(value: unknown): URL {
  if (typeof value !== 'string' || value.length > 4096 || !value.startsWith('file:///')
    || /[\x00-\x1f\x7f]/.test(value)) throw new Error('Completions require a local source file.')
  const url = new URL(value)
  if (url.protocol !== 'file:' || url.host || url.username || url.password || url.search || url.hash) {
    throw new Error('Completions require a local source file.')
  }
  return url
}

function boundedSource(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length <= max && Buffer.byteLength(value) <= max
    && !/[\0\uD800-\uDFFF]/u.test(value)
}

export function checkedCopilotDocument(value: unknown): CopilotDocument {
  const row = value as Partial<CopilotDocument> | null
  if (!row || typeof row !== 'object' || Array.isArray(row)
    || typeof row.languageId !== 'string' || !languagePattern.test(row.languageId)
    || typeof row.version !== 'number' || !Number.isSafeInteger(row.version) || row.version < 1
    || !boundedSource(row.text, documentLimit)) throw new Error('Copilot requires a current, bounded local source document.')
  try { copilotFileUrl(row.uri) } catch { throw new Error('Copilot requires a current, bounded local source document.') }
  return { uri: row.uri as string, languageId: row.languageId, version: row.version, text: row.text }
}

export function checkedCopilotPosition(document: CopilotDocument, value: unknown): CopilotPosition {
  const row = value as Partial<CopilotPosition> | null
  if (!row || typeof row.line !== 'number' || typeof row.character !== 'number'
    || !Number.isSafeInteger(row.line) || !Number.isSafeInteger(row.character) || row.line < 0 || row.character < 0) {
    throw new Error('Completion position is outside the document.')
  }
  const line = document.text.split(/\r\n|\r|\n/)[row.line]
  if (line === undefined || row.character > line.length) throw new Error('Completion position is outside the document.')
  return { line: row.line, character: row.character }
}

type WorkspaceScope = Pick<WorkspaceFiles, 'rootFor' | 'inspect'>

export async function authorizeCopilotDocument(scope: WorkspaceScope, value: unknown) {
  const row = value as Partial<CopilotSourceDocument> | null
  const path = row?.path
  if (!row || typeof row !== 'object' || Array.isArray(row) || typeof path !== 'string' || path.length > 4096
    || path.includes('\0') || !isAbsolute(path)) throw new Error('Copilot requires a current, bounded local source document.')
  // Monaco serializes Windows drive letters in lowercase. Authorize the exact
  // disk path from the tab first and create the server URI in the main process.
  const document = checkedCopilotDocument({ ...row, uri: pathToFileURL(path).href })
  const root = scope.rootFor(path)
  if (!root || isSensitiveCopilotPath(path) || containsRecognizableCredential(document.text)) {
    throw new Error('Completions require a non-sensitive source file in the open workspace.')
  }
  const inspected = await scope.inspect(path, 'file')
  if (inspected.path !== path || scope.rootFor(inspected.path) !== root) throw new Error('The source file changed.')
  return { document: { ...document, uri: pathToFileURL(inspected.path).href }, root, path }
}

export async function authorizeCopilotContext(scope: WorkspaceScope, root: string, activePath: string,
  approved: boolean, value: unknown): Promise<CopilotContextFile[]> {
  if (!approved || !Array.isArray(value) || value.length > contextFileLimit) return []
  const seen = new Set([activePath])
  const result: CopilotContextFile[] = []
  for (const entry of value) {
    const row = entry as Partial<CopilotContextReference> | null
    const path = row?.path
    if (!row || typeof row !== 'object' || Array.isArray(row) || typeof path !== 'string' || !isAbsolute(path)) continue
    try {
      if (seen.has(path) || scope.rootFor(path) !== root || isSensitiveCopilotPath(path)) continue
      const inspected = await scope.inspect(path, 'file')
      if (inspected.path !== path || scope.rootFor(inspected.path) !== root || inspected.stats.size > BigInt(contextInputLimit)) continue
      const { data, stats } = await readStableBytes(path, contextInputLimit)
      if (revision(inspected.stats) !== revision(stats)) continue
      const text = sourceDecoder.decode(data)
      if (!boundedSource(text, contextInputLimit) || containsRecognizableCredential(text)) continue
      seen.add(path)
      result.push({ uri: pathToFileURL(path).href, text,
        languageId: typeof row.languageId === 'string' && languagePattern.test(row.languageId) ? row.languageId : 'text' })
    } catch { /* Closed, moved, or unapproved files are excluded. */ }
  }
  return result
}
