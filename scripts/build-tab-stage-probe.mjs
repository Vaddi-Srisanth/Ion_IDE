import assert from 'node:assert/strict'
import { cp, readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const { values } = parseArgs({ options: {
  source: { type: 'string' }, dist: { type: 'string' }, out: { type: 'string' },
} })
assert.ok(values.source && values.dist && values.out, 'Pass --source, --dist and a new --out directory.')
const source = resolve(values.source)
const dist = resolve(values.dist)
const output = resolve(values.out)
const requireFromSource = createRequire(join(source, 'package.json'))

// A separate renderer build adds User Timing marks. The production artifact,
// preload, main process, native helpers, preferences and runtime fuses are untouched.
const mark = (name) => `if (globalThis.__ionTabProfile?.isActive()) performance.mark('ion-tab-stage:${name}');`
const before = (name, anchor) => [anchor, `${mark(name)}\n    ${anchor}`]
const after = (name, anchor) => [anchor, `${anchor}\n    ${mark(name)}`]
const component = (name, anchor) => [anchor, `${anchor}\n  ${mark(`${name}-render`)}\n  useLayoutEffect(() => { ${mark(`${name}-commit`)} });`]
const patches = new Map([
  ['App.tsx', [
    component('app', 'export function App() {'),
    ['setSourceControlDiff(undefined); documents.select(id); }, [documents]);',
      `${mark('tab-handler-start')} setSourceControlDiff(undefined); documents.select(id); ${mark('tab-handler-end')} }, [documents]);`],
  ]],
  ['Workbench.tsx', [component('workbench', 'export function Workbench(props: WorkbenchProps) {')]],
  ['documents.ts', [
    ['this.activeId = id;\n      this.publish();\n    }\n  };\n\n  move',
      `${mark('documents-start')}\n      this.activeId = id;\n      this.publish();\n      ${mark('documents-end')}\n    }\n  };\n\n  move`],
  ]],
  ['editor-groups.ts', [
    after('groups-start', '    this.syncing = true'),
    ['    } finally {\n      this.syncing = false', `    } finally {\n      ${mark('groups-end')}\n      this.syncing = false`],
  ]],
  ['MonacoSurface.tsx', [
    before('monaco-effect', 'const oldId = displayed.current;'),
    ['      const view = instance.saveViewState();\n      if (view) localViews.current.set(oldId, view);\n      modelPool.release(oldId, ownerKey);',
      `      ${mark('view-save-start')}\n      const view = instance.saveViewState();\n      if (view) localViews.current.set(oldId, view);\n      modelPool.release(oldId, ownerKey);\n      ${mark('view-save-end')}`],
    ['    async function show() {\n      if (!instance) return;\n      instance.setModel(null);',
      `    async function show() {\n      if (!instance) return;\n      ${mark('model-detach-start')}\n      instance.setModel(null);\n      ${mark('model-detach-end')}`],
    ['      const model = await modelPool.acquire(selected, language, ownerKey);',
      `      ${mark('model-acquire-start')}\n      const model = await modelPool.acquire(selected, language, ownerKey);\n      ${mark('model-acquire-end')}`],
    ['      if (instance.getModel() !== model) {\n        instance.setModel(model);',
      `      if (instance.getModel() !== model) {\n        ${mark('model-attach-start')}\n        instance.setModel(model);\n        ${mark('model-attach-end')}\n        ${mark('view-restore-start')}`],
    before('view-restore-end', 'const cursor = documents.takeInitialCursor(tabId);'),
    before('monaco-ready', 'setLoaded(tabId);'),
  ]],
])

const probe = {
  name: 'ion-tab-stage-probe',
  enforce: 'pre',
  transform(code, id) {
    const match = /\/src\/renderer\/([^/]+)$/.exec(id.replaceAll('\\', '/'))
    const edits = match && patches.get(match[1])
    if (!edits) return
    code = code.replaceAll('\r\n', '\n')
    for (const [anchor, replacement] of edits) {
      const index = code.indexOf(anchor)
      assert.ok(index >= 0 && code.lastIndexOf(anchor) === index, `Tab stage anchor changed in ${match[1]}: ${anchor}`)
      code = code.slice(0, index) + replacement + code.slice(index + anchor.length)
    }
    matched.add(match[1])
    return { code, map: null }
  },
}
const matched = new Set()
await readFile(join(dist, 'main', 'index.cjs'))
await cp(dist, output, { recursive: true, force: false, errorOnExist: true })
const { build } = await import(pathToFileURL(requireFromSource.resolve('vite')).href)
process.chdir(source)
await build({
  configFile: join(source, 'vite.config.ts'),
  build: { outDir: join(output, 'renderer'), emptyOutDir: true },
  define: { 'import.meta.env.VITE_ION_EAGER_EDITOR': '"0"' },
  plugins: [probe],
})
assert.deepEqual([...matched].sort(), [...patches.keys()].sort(), 'All stage probes must reach the diagnostic bundle.')
for (const directory of ['pdf-assets', 'licenses']) {
  await cp(join(dist, 'renderer', directory), join(output, 'renderer', directory), { recursive: true })
}
