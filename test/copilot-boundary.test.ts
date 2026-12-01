import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { authorizeCopilotContext, authorizeCopilotDocument, checkedCopilotPosition } from '../src/main/copilot/boundary'
import { WorkspaceFiles } from '../src/main/files'

test('only explicitly approved ordinary files from the active workspace root supply related context', async t => {
  const temporary = await mkdtemp(join(tmpdir(), 'ion-completion-context-'))
  t.after(() => rm(temporary, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }))
  const parent = await realpath(temporary)
  const root = join(parent, 'project'), neighbor = join(parent, 'neighbor')
  await Promise.all([mkdir(root), mkdir(neighbor)])
  const entry = async (folder: string, name: string, text: string) => {
    const path = join(folder, name)
    await writeFile(path, text)
    return { path, uri: pathToFileURL(path).href, languageId: 'typescript', text, version: 1 }
  }
  const active = await entry(root, 'app.ts', 'const answer = ')
  const helper = await entry(root, 'helper #.ts', 'export const answer = 42')
  const outside = await entry(neighbor, 'other.ts', 'export const other = 17')
  const sensitive = await entry(root, '.env.local', 'TEST_CONFIGURATION=fixture')
  const scope = new WorkspaceFiles()
  await scope.grant(root, 'folder', true)
  await scope.addRoot(neighbor, true)
  const document = await authorizeCopilotDocument(scope, active)
  assert.equal(document.path, active.path)
  assert.equal(document.document.uri, active.uri)
  assert.deepEqual(checkedCopilotPosition(document.document, { line: 0, character: active.text.length }), { line: 0, character: active.text.length })
  assert.throws(() => checkedCopilotPosition(document.document, { line: 0, character: active.text.length + 1 }), /outside/)
  assert.deepEqual(await authorizeCopilotContext(scope, document.root, document.path, false, [helper]), [])
  assert.deepEqual((await authorizeCopilotContext(scope, document.root, document.path, true, [helper, outside, sensitive])).map(({ uri }) => uri),
    [helper.uri])
  assert.equal((await authorizeCopilotContext(scope, document.root, document.path, true,
    [{ ...helper, text: 'unrelated unsaved buffer' }]))[0]?.text, helper.text)
  const large = await entry(root, 'large.ts', 'x'.repeat(17 * 1024))
  assert.deepEqual(await authorizeCopilotContext(scope, document.root, document.path, true, [large]), [])
  assert.deepEqual(await authorizeCopilotContext(scope, document.root, document.path, true,
    [{ ...helper, path: join(root, 'closed.ts') }, active]), [])
  await assert.rejects(authorizeCopilotDocument(scope, sensitive), /non-sensitive/)
  await assert.rejects(authorizeCopilotDocument(scope, { ...active, path: active.uri }), /bounded local source/)
})
