// Offline browser profile shared by backup and storage acceptance tests. Only built assets may load.
import assert from 'node:assert/strict'
import { readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { after, before } from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'

const options = process.env.ORBIT_TEST_BROWSER_PATH
  ? { executablePath: process.env.ORBIT_TEST_BROWSER_PATH }
  : { channel: 'msedge' }
export const origin = 'http://127.0.0.1:43217'
const assets = new Map([
  ['/', 'dist/index.html'],
  ['/orbit.svg', 'dist/orbit.svg'],
])
let browser, helper
before(async () => {
  for (const file of await readdir('dist/assets')) assets.set('/assets/' + file, join('dist/assets', file))
  // Build only the test helper in memory. UI tests still run the production dist.
  const output = await build({
    configFile: false,
    logLevel: 'error',
    build: {
      write: false,
      lib: { entry: resolve('tests/backupHarness.mjs'), name: 'orbitBackupTests', formats: ['iife'] },
    },
  })
  helper = (Array.isArray(output) ? output[0] : output).output.find((item) => item.type === 'chunk').code
  browser = await chromium.launch(options)
})
after(async () => {
  await browser?.close()
})

export async function profile(t, width = 1100, enterApp = true, persistentRoot) {
  const settings = {
    offline: true,
    serviceWorkers: 'block',
    viewport: { width, height: 800 },
  }
  const context = persistentRoot
    ? await chromium.launchPersistentContext(persistentRoot, { ...options, ...settings })
    : await browser.newContext(settings)
  const unexpected = []
  await context.route('**/*', (route) => {
    const r = route.request(),
      u = new URL(r.url())
    const path = u.origin === origin && !u.search && r.method() === 'GET' && assets.get(u.pathname)
    if (path) return route.fulfill({ path })
    unexpected.push(r.method() + ' ' + u.origin + ' ' + r.resourceType())
    return route.abort()
  })
  t.after(async () => {
    await context.close()
    assert.deepEqual(unexpected, [], 'No unapproved network requests')
  })
  const tab = async ({ enterApp = true } = {}) => {
    const page = await context.newPage()
    page.setDefaultTimeout(12000)
    page.on('console', (msg) => {
      if (/虚构同名|example A|ORBIT_PRIVATE_FIXTURE|\b[a-f\d]{64}\b/iu.test(msg.text()))
        unexpected.push('logged sample')
    })
    if (enterApp) await enter(page)
    return page
  }
  return { context, tab, page: await tab({ enterApp }) }
}

export async function enter(page) {
  await page.goto(origin)
  // Cold startup can exceed the normal action timeout under CI CPU contention.
  await page.locator('.module-card[data-module="knowledge"]').waitFor({ timeout: 45_000 })
  await page.locator('.module-card[data-module="knowledge"]').click()
  await page.getByRole('button', { name: '备份与恢复' }).waitFor()
  await page.addScriptTag({ content: helper })
  await page
    .getByRole('list', { name: '已保存文件' })
    .or(page.getByText(/还没有文件/))
    .first()
    .waitFor()
}
