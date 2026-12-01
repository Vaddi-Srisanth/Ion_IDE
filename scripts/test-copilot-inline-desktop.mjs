import assert from 'node:assert/strict'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import {
  artifact, close, eventually, launch, openFolder, openFromExplorer, stubDialogs, withScratch,
} from './desktop-harness.mjs'

const { values } = parseArgs({ options: { target: { type: 'string', default: 'dist' } } })
const target = await artifact(values.target)
const editorModules = (await readdir(join(target.path, 'renderer/assets'))).filter(name => /^editor\.api-[\w-]+\.js$/.test(name))
assert.equal(editorModules.length, 1, 'Expected one production Monaco API bundle.')

await withScratch('copilot-inline', async scratch => {
  const profile = join(scratch, 'profile')
  const directory = join(scratch, 'workspace')
  const program = join(directory, 'score.py')
  const initialSource = 'def score():\n    \n'
  const expectedSource = 'def score():\n    return 42\n'
  await Promise.all([mkdir(profile), mkdir(directory)])
  await Promise.all([
    writeFile(program, initialSource),
    writeFile(join(profile, 'preferences.json'), JSON.stringify({
      version: 1, settings: { autoSave: true, autoSaveDelay: 250, checkUpdatesOnLaunch: false },
    })),
  ])

  const session = await launch(target, profile)
  const { app, page } = session
  let failure
  try {
    await page.context().setOffline(true)
    await stubDialogs(app, { folder: directory })
    await openFolder(page, { directory, program })
    await openFromExplorer(page, program, 'def score')

    // Keep preload, Monaco and the workbench real. Substitute the backend
    // only inside this disposable main process so the test needs no account.
    await app.evaluate(({ ipcMain }) => {
      const state = { requests: [], shown: [], accepted: [], release: null, enabled: false }
      globalThis.ionInlineFixture = state
      const replace = (name, handler) => {
        const channel = 'ion:copilot-' + name
        ipcMain.removeHandler(channel)
        ipcMain.handle(channel, (_event, ...args) => handler(...args))
      }
      replace('activate', provider => {
        if (provider !== 'github') throw new Error('Fixture expected GitHub Copilot.')
        state.enabled = true
        return { kind: 'Normal', message: 'Fixture ready.', busy: false }
      })
      replace('deactivate', () => { state.enabled = false })
      replace('complete', (id, document, position, triggerKind) => {
        if (!state.enabled) return []
        state.requests.push({ id, document, position, triggerKind })
        const range = { start: { line: 1, character: 4 }, end: position }
        if (document.text === 'def score():\n    re\n' && !state.release) {
          return new Promise(resolve => {
            state.release = () => resolve([{ id: 'stale', text: 'return 99', range, version: document.version }])
          })
        }
        if (document.text === 'def score():\n    ret\n') {
          return [{ id: 'current', text: 'return 42', range, version: document.version }]
        }
        if (document.text === 'def score():\n    return 42 + \n') {
          return [{ id: 'secondary', text: '7', range: { start: position, end: position }, version: document.version }]
        }
        return []
      })
      replace('cancel-completion', () => {})
      replace('close-document', () => {})
      replace('shown', id => { state.shown.push(id) })
      replace('accepted', id => { state.accepted.push(id) })
    })

    const copilot = page.getByTestId('copilot-status')
    await copilot.click()
    await copilot.and(page.locator('[aria-pressed="true"]')).waitFor()
    const editorState = await page.evaluate(async name => {
      const { editor } = await import(new URL('assets/' + name, location.href).href)
      const instance = editor.getEditors().find(item => item.getDomNode()?.closest('[data-testid="editor"]'))
      if (!instance?.getModel()) throw new Error('The production Python editor did not open.')
      window.ionInlineFixtureEditor = instance
      instance.setPosition({ lineNumber: 2, column: 5 })
      instance.focus()
      return {
        language: instance.getModel().getLanguageId(),
        version: instance.getModel().getVersionId(),
        inlineController: Boolean(instance.getContribution('editor.contrib.inlineCompletionsController')),
        triggerAction: Boolean(instance.getAction('editor.action.inlineSuggest.trigger')),
      }
    }, editorModules[0])
    assert.equal(editorState.language, 'python')
    assert.equal(editorState.inlineController, true, 'The production Monaco editor has no inline completion controller.')
    assert.equal(editorState.triggerAction, true, 'The production Monaco editor has no inline suggestion action.')

    await page.keyboard.type('re')
    await eventually(() => app.evaluate(() => Boolean(globalThis.ionInlineFixture.release)),
      'Typing Python did not start an automatic inline completion request.')
    await page.keyboard.type('t')
    await app.evaluate(() => globalThis.ionInlineFixture.release())
    await eventually(() => app.evaluate(() => globalThis.ionInlineFixture.requests.some(
      row => row.document.text === 'def score():\n    ret\n')), 'An edited buffer did not start a current inline completion request.')
    const ghost = page.getByTestId('editor').locator('.view-line')
      .filter({ has: page.locator('.ghost-text-decoration'), hasText: /return\s+42/ })
    await ghost.waitFor()

    const requests = await app.evaluate(() => globalThis.ionInlineFixture.requests.filter(
      row => row.document.text === 'def score():\n    re\n' || row.document.text === 'def score():\n    ret\n'))
    const stale = requests.find(row => row.document.text.endsWith('re\n'))
    const current = requests.find(row => row.document.text.endsWith('ret\n'))
    assert.ok(stale && current, 'Expected requests for both Python buffer versions.')
    assert.equal(current.document.path, program)
    assert.equal(current.document.languageId, 'python')
    assert.ok(stale.document.version > editorState.version)
    assert.ok(current.document.version > stale.document.version)
    assert.deepEqual(current.position, { line: 1, character: 7 })
    assert.equal(stale.triggerKind, 2)
    assert.equal(current.triggerKind, 2)
    assert.equal(await page.evaluate(() => window.ionInlineFixtureEditor.getModel().getValue()), 'def score():\n    ret\n')

    await page.locator('.monaco-alert').filter({ hasText: /urn\s+42/ }).waitFor({ state: 'attached' })
    await page.keyboard.press('Tab')
    await eventually(async () => (await readFile(program, 'utf8')) === expectedSource,
      'The current Python completion could not be accepted and saved.')
    const seen = await app.evaluate(() => ({ shown: globalThis.ionInlineFixture.shown, accepted: globalThis.ionInlineFixture.accepted }))
    assert.ok(seen.shown.includes('current'))
    assert.ok(seen.accepted.includes('current'))
    assert.ok(!seen.shown.includes('stale') && !seen.accepted.includes('stale'), 'An obsolete Python suggestion escaped filtering.')

    await page.getByTestId('source-split-toggle').click()
    await page.locator('.secondary-monaco-host .monaco-editor').waitFor()
    await copilot.click()
    await copilot.and(page.locator('[aria-pressed="false"]')).waitFor()
    await copilot.click()
    await copilot.and(page.locator('[aria-pressed="true"]')).waitFor()
    await page.evaluate(async name => {
      const { editor } = await import(new URL('assets/' + name, location.href).href)
      const secondary = editor.getEditors().find(item => item.getDomNode()?.closest('.secondary-monaco-host'))
      if (!secondary?.getModel()) throw new Error('The secondary Python editor did not open.')
      secondary.setPosition({ lineNumber: 2, column: secondary.getModel().getLineMaxColumn(2) })
      secondary.focus()
    }, editorModules[0])
    await page.keyboard.type(' + ')
    await page.locator('.secondary-monaco-host .ghost-text-decoration').filter({ hasText: '7' }).waitFor()
    await page.locator('.monaco-alert').filter({ hasText: /^7$/ }).waitFor({ state: 'attached' })
    await page.keyboard.press('Tab')
    await eventually(async () => (await readFile(program, 'utf8')) === 'def score():\n    return 42 + 7\n',
      'The secondary Python completion could not be accepted and saved.')
    assert.ok(await app.evaluate(() => globalThis.ionInlineFixture.accepted.includes('secondary')))

    assert.equal(session.requests.length, 0, 'The offline completion fixture attempted a network request.')
    assert.deepEqual(session.errors, [], 'The production renderer reported a page error during inline completion.')
    console.log('PASS Python typing sends current Monaco versions, displays and accepts inline suggestions in both panes, and rejects stale results.')
  } catch (error) {
    failure = error
    throw error
  } finally {
    await close(session).catch(error => {
      if (!failure) throw error
      console.error('Failed to close the disposable Copilot fixture:', error.message)
    })
  }
})
