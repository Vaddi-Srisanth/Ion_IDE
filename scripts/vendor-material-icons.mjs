// Vendors a curated subset of the MIT-licensed Material Icon Theme into Ion.
// Reads the npm package (build-time source, NOT a runtime dependency), resolves
// a curated set of extensions/filenames/folders to their icons, copies only the
// needed SVGs (+ light + open variants), and emits a trimmed association module.
//   node /tmp/mit-src/gen-icons.mjs <package-dir> <ion-file-icons-dir>
//   node scripts/vendor-material-icons.mjs [out-dir]   (default src/renderer/file-icons)
// Self-contained: npm-packs material-icon-theme@MIT_VERSION into a temp dir,
// vendors the sprite + trimmed associations + LICENSE, then cleans up. Re-run to
// refresh; commit the generated sprite.generated.ts / associations.generated.ts.
import { readFile, writeFile, mkdir, copyFile, rm, readdir, mkdtemp } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const MIT_VERSION = '5.41.0'
const run = promisify(execFile)
const outDir = process.argv[2] ?? 'src/renderer/file-icons'
const scratch = await mkdtemp(join(tmpdir(), 'ion-mit-'))
const { stdout } = await run('npm', ['pack', `material-icon-theme@${MIT_VERSION}`, '--pack-destination', scratch])
await run('tar', ['-xf', join(scratch, stdout.trim()), '-C', scratch])
const pkg = join(scratch, 'package')
const theme = JSON.parse(await readFile(join(pkg, 'dist/material-icons.json'), 'utf8'))

const EXTS = ['js','mjs','cjs','jsx','ts','mts','cts','tsx','json','jsonc','json5','html','htm','xhtml','css','scss','sass','less','styl','md','markdown','mdx','py','pyi','pyc','java','class','jar','gradle','c','h','cpp','cc','cxx','hpp','hxx','cs','go','rs','rb','php','swift','kt','kts','dart','scala','lua','r','jl','pl','hs','ex','exs','erl','clj','cljs','sql','prisma','graphql','gql','sh','bash','zsh','fish','ps1','psm1','bat','cmd','yaml','yml','toml','ini','cfg','conf','properties','env','xml','plist','csv','tsv','svg','png','jpg','jpeg','gif','webp','ico','bmp','tiff','pdf','zip','tar','gz','tgz','bz2','rar','7z','xz','mp3','wav','flac','ogg','aac','m4a','mp4','mov','avi','mkv','webm',' flv','ttf','otf','woff','woff2','eot','txt','text','log','lock','vue','svelte','astro','proto','tf','tfvars','wasm','ipynb','rmd','asm','s','v','vhdl','nim','zig','ml','fs','fsx','groovy','coffee','elm','rst','adoc','tex','bib','diff','patch','map','d.ts']
const NAMES = ['package.json','package-lock.json','npm-shrinkwrap.json','tsconfig.json','tsconfig.base.json','jsconfig.json','.gitignore','.gitattributes','.gitmodules','.gitkeep','dockerfile','docker-compose.yml','docker-compose.yaml','.dockerignore','readme.md','readme','license','license.md','licence','copying','.env','.env.local','.env.development','.env.production','.eslintrc','.eslintrc.js','.eslintrc.cjs','.eslintrc.json','.eslintrc.yml','eslint.config.js','eslint.config.mjs','.eslintignore','.prettierrc','.prettierrc.json','.prettierrc.js','prettier.config.js','.prettierignore','.babelrc','.babelrc.json','babel.config.js','babel.config.json','vite.config.ts','vite.config.js','vite.config.mjs','webpack.config.js','webpack.config.ts','rollup.config.js','rollup.config.mjs','esbuild.config.js','tailwind.config.js','tailwind.config.ts','postcss.config.js','postcss.config.cjs','next.config.js','next.config.mjs','nuxt.config.ts','svelte.config.js','astro.config.mjs','angular.json','vue.config.js','jest.config.js','jest.config.ts','vitest.config.ts','playwright.config.ts','cypress.config.ts','.npmrc','.nvmrc','.node-version','yarn.lock','pnpm-lock.yaml','bun.lockb','.yarnrc','.yarnrc.yml','makefile','cmakelists.txt','cargo.toml','cargo.lock','go.mod','go.sum','requirements.txt','pyproject.toml','pipfile','pipfile.lock','setup.py','setup.cfg','poetry.lock','pom.xml','build.gradle','build.gradle.kts','settings.gradle','gradlew','.editorconfig','changelog.md','contributing.md','code_of_conduct.md','security.md','.mocharc.json','.mocharc.js','netlify.toml','vercel.json','firebase.json','now.json','procfile','.gitlab-ci.yml','.travis.yml','jenkinsfile','.prettierrc.yaml','robots.txt','manifest.json','browserslistrc','.browserslistrc','composer.json','gemfile','rakefile','.rubocop.yml','.ruby-version']
const FOLDERS = ['src','source','app','apps','components','component','pages','views','view','assets','asset','images','image','img','public','static','test','tests','__tests__','spec','__mocks__','mocks','docs','doc','documentation','node_modules','config','configs','configuration','dist','build','out','output','scripts','script','styles','style','css','sass','scss','api','apis','lib','libs','library','utils','util','utilities','hooks','context','contexts','store','stores','state','redux','models','model','services','service','controllers','controller','middleware','middlewares','routes','route','router','.git','.github','.gitlab','.vscode','.idea','bin','vendor','packages','examples','example','themes','theme','i18n','locales','locale','translations','fonts','font','video','videos','audio','music','layouts','layout','plugins','plugin','types','typings','interfaces','interface','constants','constant','helpers','helper','server','client','database','db','data','functions','function','cypress','e2e','coverage','temp','tmp','cache','download','downloads','uploads','upload','icons','svg','shared','common','core','modules','module','features','feature','widgets','screens','navigation','context','providers','backend','frontend','admin','auth','environments','environment','secrets','keys','ci','dockerfiles','docker','kubernetes','k8s','terraform','gradle','target','obj','include','libs','res','drawable','tools']

const defFile = theme.file || 'file'
const defFolder = theme.folder || 'folder'
const defFolderOpen = theme.folderExpanded || 'folder-open'
const want = new Set([defFile, defFolder, defFolderOpen])

const outExt = {}, outName = {}, outFolder = {}, outFolderOpen = {}
for (const e of EXTS) { const ic = theme.fileExtensions[e]; if (ic) { outExt[e] = ic; want.add(ic) } }
for (const n of NAMES) { const ic = theme.fileNames[n]; if (ic) { outName[n] = ic; want.add(ic) } }
for (const f of FOLDERS) {
  const ic = theme.folderNames[f]; const io = theme.folderNamesExpanded[f]
  if (ic) { outFolder[f] = ic; want.add(ic) }
  if (io) { outFolderOpen[f] = io; want.add(io) }
}
// Light-theme overrides for any icon we vendor.
const light = theme.light || {}
const lightExt = {}, lightName = {}, lightFolder = {}, lightFolderOpen = {}
for (const [k] of Object.entries(outExt)) { const ic = (light.fileExtensions || {})[k]; if (ic) { lightExt[k] = ic; want.add(ic) } }
for (const [k] of Object.entries(outName)) { const ic = (light.fileNames || {})[k]; if (ic) { lightName[k] = ic; want.add(ic) } }
for (const [k] of Object.entries(outFolder)) { const ic = (light.folderNames || {})[k]; if (ic) { lightFolder[k] = ic; want.add(ic) } }
for (const [k] of Object.entries(outFolderOpen)) { const ic = (light.folderNamesExpanded || {})[k]; if (ic) { lightFolderOpen[k] = ic; want.add(ic) } }
const lightDefaults = { file: light.file, folder: light.folder, folderExpanded: light.folderExpanded }
for (const v of Object.values(lightDefaults)) if (v) want.add(v)

// Resolve each icon name to its SVG and build a single sprite of <symbol>s.
// One parse, O(1) <use href="#mi-name"> render — cheap for large directories.
await mkdir(outDir, { recursive: true })
const defs = theme.iconDefinitions
let copied = 0, missing = []
const symbols = []
for (const name of [...want].sort()) {
  const def = defs[name]
  if (!def) { missing.push(name); continue }
  const src = join(pkg, 'dist', def.iconPath)
  const resolved = existsSync(src) ? src : join(pkg, def.iconPath.replace('./../', ''))
  if (!existsSync(resolved)) { missing.push(name); continue }
  const svg = await readFile(resolved, 'utf8')
  const viewBox = (svg.match(/viewBox="([^"]+)"/) || [,'0 0 16 16'])[1]
  const inner = svg.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '').trim()
  symbols.push(`<symbol id="mi-${name}" viewBox="${viewBox}">${inner}</symbol>`)
  copied++
}
const sprite = `<svg xmlns="http://www.w3.org/2000/svg" style="display:none" aria-hidden="true">${symbols.join('')}</svg>`
await writeFile(join(outDir, 'sprite.generated.ts'),
  `// GENERATED by scripts/vendor-material-icons (do not edit). MIT — see MATERIAL_ICONS_LICENSE.\n`
  + `export const ICON_SPRITE = ${JSON.stringify(sprite)}\n`)

const ts = (obj) => JSON.stringify(obj, null, 0)
const module = `// GENERATED by scripts/vendor-material-icons (do not edit by hand).
// Trimmed association maps for the vendored Material Icon Theme subset (MIT).
// See MATERIAL_ICONS_LICENSE. iconName -> ./assets/<iconName>.svg
export const DEFAULTS = { file: ${JSON.stringify(defFile)}, folder: ${JSON.stringify(defFolder)}, folderOpen: ${JSON.stringify(defFolderOpen)} } as const
export const LIGHT_DEFAULTS = ${ts({ file: lightDefaults.file || null, folder: lightDefaults.folder || null, folderOpen: lightDefaults.folderExpanded || null })} as const
export const FILE_EXTENSIONS: Record<string, string> = ${ts(outExt)}
export const FILE_NAMES: Record<string, string> = ${ts(outName)}
export const FOLDER_NAMES: Record<string, string> = ${ts(outFolder)}
export const FOLDER_NAMES_OPEN: Record<string, string> = ${ts(outFolderOpen)}
export const LIGHT_FILE_EXTENSIONS: Record<string, string> = ${ts(lightExt)}
export const LIGHT_FILE_NAMES: Record<string, string> = ${ts(lightName)}
export const LIGHT_FOLDER_NAMES: Record<string, string> = ${ts(lightFolder)}
export const LIGHT_FOLDER_NAMES_OPEN: Record<string, string> = ${ts(lightFolderOpen)}
`
await writeFile(join(outDir, 'associations.generated.ts'), module)
await copyFile(join(pkg, 'LICENSE'), join(outDir, 'MATERIAL_ICONS_LICENSE'))
await rm(scratch, { recursive: true, force: true })

console.log(`material-icon-theme@${MIT_VERSION} (MIT)`)
console.log(`sprite: ${copied} symbols (wanted ${want.size}); missing: ${missing.length ? missing.join(',') : 'none'}`)
console.log(`maps: ext=${Object.keys(outExt).length} names=${Object.keys(outName).length} folders=${Object.keys(outFolder).length} folderOpen=${Object.keys(outFolderOpen).length}`)
