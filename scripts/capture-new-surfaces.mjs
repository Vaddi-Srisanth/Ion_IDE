// Visual capture for the 0.12.0 surfaces (Learn workspace, Ion Chat drawer).
// Reuses the desktop harness to launch the real production build, open a
// folder, then drive Learn + Chat and screenshot them. Authoring/QA aid.
//   node scripts/capture-new-surfaces.mjs [--target dist] [--out /tmp/ion-shots-new]
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { artifact, close, createProject, launch, openFolder, stubDialogs, withScratch } from './desktop-harness.mjs'

const { values: o } = parseArgs({ options: { target: { type: 'string', default: 'dist' }, out: { type: 'string', default: '/tmp/ion-shots-new' } } })
const target = await artifact(o.target)
const out = resolve(o.out)
await mkdir(out, { recursive: true })
const shot = (page, name) => page.screenshot({ path: join(out, name + '.png') })

await withScratch('surfaces', async (scratch) => {
  const project = await createProject(join(scratch, 'project'))
  const profile = join(scratch, 'profile')
  await mkdir(profile, { recursive: true })
  const session = await launch(target, profile)
  const { app, page } = session
  try {
    await stubDialogs(app, { folder: project.directory, file: project.files[0], allowRun: true })
    await openFolder(page, project)

    // --- Ion Learn ---
    await page.getByTestId('navigate-learn').click()
    const learn = page.getByTestId('learn')
    await learn.waitFor({ timeout: 20_000 })
    // Catalog (wait for a course card, else capture whatever state rendered)
    await page.getByTestId('learn-course-python').waitFor({ timeout: 25_000 }).catch(() => {})
    await page.waitForTimeout(600)
    await shot(page, 'learn-catalog-dark')
    // Open the Python course → three-pane workspace
    const card = page.getByTestId('learn-course-python')
    if (await card.count()) {
      await card.click()
      await page.getByTestId('learn-code-editor').waitFor({ timeout: 25_000 }).catch(() => {})
      await page.waitForTimeout(900)
      await shot(page, 'learn-workspace-dark')
    }

    // --- Ion Chat drawer ---
    await page.getByTestId('toggle-chat').click()
    await page.getByTestId('chat').waitFor({ timeout: 10_000 }).catch(() => {})
    await page.waitForTimeout(500)
    await shot(page, 'chat-dark')

    const names = (await mkdir(out, { recursive: true }), ['learn-catalog-dark', 'learn-workspace-dark', 'chat-dark'])
    await writeFile(join(out, 'index.json'), JSON.stringify({ captured: names, requests: session.requests?.slice(0, 20) ?? [] }, null, 2))
    console.log('captured:', names.join(', '))
    console.log('learn-related requests:', (session.requests ?? []).filter((u) => /githubusercontent|raw\./.test(u)).length)
  } finally {
    await close(session)
  }
})
