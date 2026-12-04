// Measures Ion 0.12.0 memory/CPU while Learn and AI Chat are ACTIVELY in use,
// and checks for memory leaks across repeated open/close cycles. Uses the same
// desktop harness + process accounting as the main benchmark.
//   node scripts/benchmark-learn-chat.mjs [--target dist] [--cycles 12] [--out performance-results]
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { artifact, close, cpuPercent, createProject, launch, openFolder, resourceSnapshot, sleep, stubDialogs, withScratch } from './desktop-harness.mjs'

const { values: o } = parseArgs({ options: {
  target: { type: 'string', default: 'dist' }, cycles: { type: 'string', default: '12' }, out: { type: 'string', default: 'performance-results' },
} })
const cycles = Number(o.cycles)
const target = await artifact(o.target)
const out = resolve(o.out)
await mkdir(out, { recursive: true })

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };

await withScratch('learn-chat', async (scratch) => {
  const project = await createProject(join(scratch, 'project'))
  const profile = join(scratch, 'profile')
  await mkdir(profile, { recursive: true })
  const session = await launch(target, profile, { args: ['--js-flags=--expose-gc'] })
  const { app, page } = session
  const gcHeap = async () => page.evaluate(async () => {
    for (let i = 0; i < 4; i++) { globalThis.gc?.(); await new Promise((r) => setTimeout(r, 60)); }
    const m = performance.memory; return m ? Math.round(m.usedJSHeapSize / 1048576 * 10) / 10 : null;
  });
  const report = { schemaVersion: 1, generatedAt: new Date().toISOString(), target: o.target, cycles, samples: {} }
  try {
    await stubDialogs(app, { folder: project.directory, file: project.files[0], allowRun: true })
    await openFolder(page, project)
    await sleep(1500)

    const snap = () => resourceSnapshot(session)
    const codeBaseline = await snap()
    report.samples.codeIdleRssMiB = codeBaseline.rssMiB

    // --- Learn actively open (content + Monaco loaded) ---
    await page.getByTestId('navigate-learn').click()
    await page.getByTestId('learn').waitFor({ timeout: 25_000 })
    await page.getByTestId('learn-course-python').waitFor({ timeout: 25_000 }).catch(() => {})
    const card = page.getByTestId('learn-course-python')
    if (await card.count()) { await card.click(); await page.getByTestId('learn-code-editor').waitFor({ timeout: 25_000 }).catch(() => {}); }
    await sleep(1500)
    const learnActive1 = await snap()
    await sleep(4000)
    const learnActive2 = await snap()
    report.samples.learnActiveRssMiB = learnActive2.rssMiB
    report.samples.learnActiveCpuPercent = cpuPercent(learnActive1, learnActive2)

    // --- Chat drawer also open ---
    await page.getByTestId('toggle-chat').click()
    await page.getByTestId('chat').waitFor({ timeout: 10_000 }).catch(() => {})
    await sleep(1500)
    const bothActive = await snap()
    report.samples.learnPlusChatRssMiB = bothActive.rssMiB
    await page.getByRole('button', { name: 'Close Chat' }).click() // close chat

    // Heap baseline AFTER Learn+Chat have loaded once (so one-time cost is excluded),
    // measured post-GC so only retained memory counts.
    await page.getByRole('button', { name: 'Code', exact: true }).click().catch(() => {})
    await sleep(800);
    report.samples.heapBeforeCyclesMiB = await gcHeap();

    // --- Leak test: repeatedly open/close Learn + Chat ---
    const rssTrail = []
    for (let i = 0; i < cycles; i++) {
      await page.getByRole('button', { name: 'Code', exact: true }).click().catch(() => {}) // back to Code
      await sleep(250)
      await page.getByTestId('navigate-learn').click()
      await page.getByTestId('learn').waitFor({ timeout: 15_000 }).catch(() => {})
      await page.getByTestId('toggle-chat').click()
      await sleep(150)
      await page.getByRole('button', { name: 'Close Chat' }).click().catch(() => {})
      await sleep(200)
      if (i === 0 || i === cycles - 1 || i % 4 === 3) rssTrail.push({ cycle: i + 1, rssMiB: (await snap()).rssMiB })
    }
    // settle, then final
    await page.getByRole('button', { name: 'Code', exact: true }).click().catch(() => {})
    await sleep(2000)
    report.samples.heapAfterCyclesMiB = await gcHeap();
    report.samples.heapGrowthMiB = Number(((report.samples.heapAfterCyclesMiB ?? 0) - (report.samples.heapBeforeCyclesMiB ?? 0)).toFixed(1));
    const afterCycles = await snap()
    report.samples.afterCyclesRssMiB = afterCycles.rssMiB
    report.samples.rssTrail = rssTrail
    report.samples.rootAlive = afterCycles.rootAlive

    const name = `learn-chat-${o.target}-${Date.now()}.json`
    await writeFile(join(out, name), JSON.stringify(report, null, 2))
    console.log('Active-usage + leak report:', join(out, name))
    console.log(JSON.stringify(report.samples, null, 2))
  } finally {
    await close(session)
  }
})
