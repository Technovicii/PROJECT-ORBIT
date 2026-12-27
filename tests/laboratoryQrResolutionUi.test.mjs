// Real loopback Vite servers. Nothing is uploaded: inputs, PNG and camera refusal are synthetic.
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { createServer, preview } from 'vite'

const button = (page, name) => page.getByRole('button', { name, exact: true })
const tab = (page, name) => page.getByRole('tab', { name, exact: true })
const source = '星图实验室 · 合成样例 🛰️\n中文 / café / 日本語'
async function openServer(t, mode) {
  const base = { host: '127.0.0.1', port: 0, open: false }
  let server
  if (mode === 'dev') {
    const cacheDir = await mkdtemp(join(tmpdir(), 'orbit-qr-dev-'))
    t.after(async () => { await server?.close(); await rm(cacheDir, { recursive: true, force: true }) })
    server = await createServer({ cacheDir, logLevel: 'error', server: { ...base, watch: null } })
    await server.listen()
  } else {
    server = await preview({ logLevel: 'error', preview: base })
    t.after(() => server.close())
  }
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port
  const browser = await chromium.launch(process.env.ORBIT_TEST_BROWSER_PATH
    ? { executablePath: process.env.ORBIT_TEST_BROWSER_PATH } : { channel: 'msedge' })
  t.after(() => browser.close())
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' })
  const page = await context.newPage()
  page.setDefaultTimeout(30_000)
  const external = [], errors = [], paths = []
  await context.route(/^https?:/, route => {
    const url = new URL(route.request().url())
    if (url.origin === origin) { paths.push(url.pathname); return route.continue() }
    external.push(url.origin)
    return route.abort()
  })
  page.on('pageerror', err => errors.push(err.message))
  t.after(() => assert.deepEqual(external, [], 'no external web requests'))
  return { page, origin, errors, paths }
}
async function lab(page, origin) {
  await page.goto(origin)
  await page.locator('.module-card[data-module="laboratory"]').click({ timeout: 45_000 })
  await page.getByRole('heading', { level: 2, name: '工具实验室', exact: true }).waitFor()
}
async function shot(page, basename) {
  const dir = process.env.ORBIT_QR_RESOLUTION_SCREENSHOTS
  if (!dir) return
  await mkdir(dir, { recursive: true })
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: join(dir, basename + '.png'), animations: 'disabled' })
}

for (const mode of ['dev', 'preview']) {
  test('#60 Vite ' + mode + '：两入口、切换与刷新，相机拒绝后本地识别真实 Unicode PNG', {timeout: 150_000}, async t => {
    const { page, origin, errors, paths } = await openServer(t, mode)
    await lab(page, origin)
    await button(page, '生成').click()
    const field = page.getByLabel('需要编码的文本', { exact: true })
    await field.fill(source)
    await page.getByRole('img', { name: '生成的二维码', exact: true }).waitFor()
    await shot(page, mode + '-generate-desktop')
    const [file] = await Promise.all([page.waitForEvent('download'), button(page, '下载二维码').click()])
    assert.equal(file.suggestedFilename(), 'ORBIT-QR-512.png')
    const pieces = []
    for await (const data of await file.createReadStream()) pieces.push(data)
    const buffer = Buffer.concat(pieces)
    assert.equal(buffer.subarray(0,8).toString('hex'), '89504e470d0a1a0a')
    for (const width of [899, 900, 320, 1440]) {
      await page.setViewportSize({width, height: 900})
      await tab(page, '识别').click()
      await page.getByRole('heading', { name: '读取二维码' }).waitFor()
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), String(width))
      await tab(page, '生成').click()
      assert.equal(await field.inputValue(), source)
    }
    // A refresh can reset in-memory navigation; both entrances must still work without clearing storage.
    await page.reload()
    await page.locator('.module-card[data-module="laboratory"]').click({ timeout: 45_000 })
    await button(page, '识别').click()
    await page.evaluate(() => {
      navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('Synthetic camera refusal', 'NotAllowedError') }
    })
    await button(page, '开启摄像头').click()
    await page.getByRole('alert').filter({ hasText: '未获得摄像头权限' }).waitFor()
    await page.getByLabel('选择二维码图片').setInputFiles({name:'合成样例.png', mimeType:'image/png', buffer})
    await page.waitForFunction(v => document.querySelector('textarea[aria-label="二维码原始结果"]')?.value === v, source)
    await shot(page, mode + '-scan-desktop')
    await page.setViewportSize({width:320, height:800})
    await page.emulateMedia({colorScheme:'dark', reducedMotion:'reduce'})
    await page.getByLabel('二维码原始结果').scrollIntoViewIfNeeded()
    await shot(page, mode + '-scan-320')
    assert.deepEqual(errors, [])
    if (mode === 'dev') {
      for (const target of ['QrScanner.tsx','qrScanUtils.ts'])
        assert.ok(paths.includes('/src/laboratory/tools/qr/' + target), target + ' actually requested')
    } else assert.ok(paths.some(path => /^\/assets\/qr-[^/]+\.js$/.test(path)), 'built QR chunk actually requested')
  })
}

test('#60 production：连续失败才展示固定脱敏诊断；可复制或手选，修复重试后两组草稿不丢失', { timeout: 120_000 }, async t => {
  const { page, origin } = await openServer(t, 'preview')
  const marker = 'ORBIT_PRIVATE_FIXTURE_本次草稿'
  const formula = '16×39+2', json = JSON.stringify({ note: marker })
  await page.addInitScript(() => {
    window.qaDenyCopy = false
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async value => {
      if (window.qaDenyCopy) throw new DOMException('Synthetic denial', 'NotAllowedError')
      window.qaCopied = value
    } } })
  })
  await lab(page, origin)
  await button(page, '科学计算器').click()
  const expr = page.getByLabel('表达式', { exact: true })
  await expr.fill(formula)
  await button(page, '工具实验室').click()
  await button(page, 'JSON').click()
  const raw = page.getByLabel('JSON 原文', {exact:true})
  await raw.fill(json)
  await button(page, '工具实验室').click()
  let blocked = 0, blocking = true
  await page.route(/\/assets\/qr-[^/]+\.js$/, route => {
    if (!blocking) return route.fallback()
    blocked++
    return route.abort('failed')
  })
  await button(page, '识别').click()
  const failure = page.getByRole('alert').filter({ hasText: '暂时无法打开' })
  await failure.waitFor()
  assert.ok(blocked > 0)
  assert.equal(await failure.locator('details').count(), 0)
  await button(failure, '重试加载').click()
  await failure.getByText('工具加载失败，可刷新页面或查看错误详情。', {exact:true}).waitFor()
  await failure.getByText('错误详情', {exact:true}).click()
  const diagnostic = 'PROJECT ORBIT · LAB_MODULE_LOAD · 工具模块加载失败'
  await failure.getByText(diagnostic, {exact:true}).waitFor()
  const visible = await failure.innerText()
  for (const privateData of [marker, formula, origin, '/assets/', '\\', 'Error:', 'Stack:']) assert.ok(!visible.includes(privateData))
  await button(failure, '复制脱敏错误信息').click()
  await failure.getByText('已复制脱敏错误信息。', {exact:true}).waitFor()
  assert.equal(await page.evaluate(() => window.qaCopied), diagnostic)
  await page.evaluate(() => { window.qaDenyCopy = true })
  await button(failure, '复制脱敏错误信息').click()
  await failure.getByText('复制失败，请手动选择上方的错误信息。', {exact:true}).waitFor()
  await shot(page, 'preview-safe-retry')
  // Lift the failed JS request; retry the actual interrupted tool without reloading or remounting the lab.
  blocking = false
  await button(failure, '重试加载').click()
  await page.getByRole('heading', {name:'读取二维码'}).waitFor()
  await button(page, '工具实验室').click()
  await button(page, '科学计算器').click()
  assert.equal(await expr.inputValue(), formula)
  await button(page, '工具实验室').click()
  await button(page, 'JSON').click()
  assert.equal(await raw.inputValue(), json)
})
