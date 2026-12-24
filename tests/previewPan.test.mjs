import assert from 'node:assert/strict'
import test from 'node:test'
import { profile } from './browserProfile.mjs'
import { zipFixture } from './previewFixtures.mjs'

const button = (page, name) => page.getByRole('button', { name, exact: true })

// Two portrait pages with the same corner chart. Use the browser's own JPEG encoder.
function portraitPdf(jpeg) {
  const stream = (dict, data) => Buffer.concat([
    Buffer.from('<< ' + dict + ' /Length ' + data.length + ' >>\nstream\n'), data, Buffer.from('\nendstream'),
  ])
  const page = '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 800 1100] /Resources << /XObject << /Chart 5 0 R >> >> /Contents 6 0 R >>'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] >>', page, page,
    stream('/Type /XObject /Subtype /Image /ColorSpace /DeviceRGB /Width 800 /Height 1100 /BitsPerComponent 8 /Filter /DCTDecode', jpeg),
    stream('', Buffer.from('q 800 0 0 1100 0 0 cm /Chart Do Q')),
  ]
  const parts = [Buffer.from('%PDF-1.4\n')]
  let offset = parts[0].length, index = 'xref\n0 7\n0000000000 65535 f \n'
  for (const [i, object] of objects.entries()) {
    index += String(offset).padStart(10, '0') + ' 00000 n \n'
    const part = Buffer.concat([Buffer.from((i + 1) + ' 0 obj\n'), Buffer.from(object), Buffer.from('\nendobj\n')])
    parts.push(part)
    offset += part.length
  }
  return Buffer.concat([...parts, Buffer.from(index + 'trailer\n<< /Root 1 0 R /Size 7 >>\nstartxref\n' + offset + '\n%%EOF\n')])
}

async function setup(page) {
  const [png, jpg] = await page.evaluate(() => ['png', 'jpeg'].map(format => {
    const c = document.createElement('canvas')
    const w = c.width = format === 'png' ? 1200 : 800
    const h = c.height = format === 'png' ? 800 : 1100
    const ctx = c.getContext('2d')
    ctx.fillStyle = '#f1f6fb'
    ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = '#c3d6e8'
    for (let i = 0; i < w; i += 25) ctx.fillRect(i, 0, 1, h)
    for (let j = 0; j < h; j += 25) ctx.fillRect(0, j, w, 1)
    ctx.strokeStyle = '#386792'
    ctx.lineWidth = 2
    ctx.strokeRect(5, 5, w - 10, h - 10)
    for (const [i, letter] of [...'ABCD'].entries()) {
      const x = i % 2 ? w - 58 : 58, y = i >= 2 ? h - 58 : 58
      ctx.fillStyle = ['#126b70', '#315789', '#884287', '#a64b24'][i]
      ctx.beginPath()
      ctx.arc(x, y, 38, 0, 2 * Math.PI)
      ctx.fill()
      ctx.fillStyle = 'white'
      ctx.font = 'bold 42px Arial'
      ctx.textAlign = 'center'
      ctx.fillText(letter, x, y + 15)
      ctx.fillStyle = '#244664'
      ctx.font = 'bold 14px Arial'
      ctx.fillText('X ' + x + '   Y ' + y, i % 2 ? x - 108 : x + 108, y + 5)
    }
    return c.toDataURL('image/' + format, .95).split(',')[1]
  }))
  const files = [['四角图.png', Buffer.from(png, 'base64')], ['四角图.pdf', portraitPdf(Buffer.from(jpg, 'base64'))]]
  const filler = Array.from({ length: 14 }, (_, i) => ['四角说明' + i + '.txt', 'sample ' + i])
  const archive = await zipFixture([...filler, ...files])
  const types = { png: 'image/png', pdf: 'application/pdf', zip: 'application/zip', txt: 'text/plain' }
  const inputs = [...files, ['四角图.zip', archive], ...filler].map(([name, data]) => ({
    name, mimeType: types[name.split('.').pop()], buffer: Buffer.from(data),
  }))
  await page.getByLabel('选择文件', { exact: true }).setInputFiles(inputs)
  await page.getByRole('button', { name: /确认导入/ }).click()
  await page.getByText('已保存 ' + inputs.length + ' 份资料', { exact: true }).waitFor()
}

const frame = page => page.locator('.zoom-frame')
const position = page => frame(page).evaluate(el => ({
  x: el.scrollLeft, y: el.scrollTop, maxX: el.scrollWidth - el.clientWidth, maxY: el.scrollHeight - el.clientHeight,
  cx: (el.scrollLeft + el.clientWidth / 2) / el.scrollWidth,
  cy: (el.scrollTop + el.clientHeight / 2) / el.scrollHeight,
}))

async function drag(page, dx, dy) {
  const box = await frame(page).boundingBox()
  const x = box.x + box.width / 2, y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x - dx, y - dy, { steps: 3 })
  await page.mouse.up()
  assert.equal(await frame(page).getAttribute('data-dragging'), null)
}

async function corner(page, right, bottom) {
  const box = await frame(page).boundingBox()
  // Use repeated physical drags, including release beyond the viewport.
  for (let i = 0; i < 16; i++) {
    const { x, y, maxX, maxY } = await position(page)
    assert.ok(maxX > 0 && maxY > 0)
    if (x === (right ? maxX : 0) && y === (bottom ? maxY : 0)) return
    await drag(page, (right ? 1 : -1) * box.width * .7, (bottom ? 1 : -1) * box.height * .7)
  }
  assert.fail('Cannot reach corner ' + JSON.stringify(await position(page)))
}

async function zoomIn(page, pdf) {
  await button(page, '100% 原始比例').click()
  for (let i = 0; i < 4; i++) await button(page, pdf ? '放大 PDF' : '放大图片').click()
  await page.getByText('200%', { exact: true }).waitFor()
  if (pdf) await page.locator('canvas').waitFor({ state: 'visible' })
}

test('横图、纵向双页 PDF 及 ZIP 成员在 200% 时拖到四角，翻页保持倍率，返回目录保留滚动', async t => {
  const { page } = await profile(t, 1440)
  await setup(page)
  await page.getByLabel('搜索资料').fill('四角图')
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'light' })
  for (const zip of [false, true]) {
    if (zip) await button(page, '预览：四角图.zip').click()
    for (const pdf of [false, true]) {
      const name = '四角图.' + (pdf ? 'pdf' : 'png')
      const trigger = button(page, zip ? '预览 ' + name : '预览：' + name)
      await trigger.scrollIntoViewIfNeeded()
      const directory = page.locator('.zip-directory')
      const top = zip && await directory.evaluate(el => el.scrollTop)
      await trigger.click()
      await page.locator(pdf ? 'canvas' : '.zoom-sheet img').waitFor({ state: 'visible' })
      await page.waitForFunction(() => document.querySelector('.zoom-sheet')?.offsetWidth > 1)
      const fit = await position(page)
      assert.equal(fit.maxX + fit.maxY, 0)
      await zoomIn(page, pdf)
      const listTop = await page.locator('main').evaluate(el => el.scrollTop)
      for (const letter of 'ADBC') {
        await corner(page, 'BD'.includes(letter), 'CD'.includes(letter))
        assert.equal(await page.locator('.zoom-buttons span').textContent(), '200%')
        if (process.env.ORBIT_PREVIEW_EVIDENCE && 'AD'.includes(letter)) {
          await page.mouse.move(10, 10)
          await page.screenshot({ path: 'docs/preview-17/' + (zip ? 'zip-' : '') + (pdf ? 'pdf-' : 'png-') + letter + '.png' })
        }
      }
      assert.equal(await page.locator('main').evaluate(el => el.scrollTop), listTop)
      if (pdf) {
        await button(page, '下一页').click()
        await page.getByLabel('PDF 第 2 页').waitFor({ state: 'visible' })
        assert.equal((await position(page)).y, 0)
        assert.equal(await page.locator('.zoom-buttons span').textContent(), '200%')
      }
      await button(page, '适应窗口').click()
      const reset = await position(page)
      assert.equal(reset.maxX + reset.maxY, 0)
      if (zip) {
        await button(page, '返回 ZIP 目录').click()
        assert.equal(await directory.evaluate(el => el.scrollTop), top)
        assert.ok(await trigger.evaluate(el => el === document.activeElement))
      }
    }
  }
})

async function settled(page) {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
}

test('侧栏切换、搜索和滚动位置、焦点、连续缩放定位、栏宽、展开、键盘与失焦释放', async t => {
  const { page } = await profile(t, 1440)
  await setup(page)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.getByLabel('搜索资料').fill('四角')
  const main = page.locator('main')
  const first = button(page, '预览：四角图.png')
  const second = button(page, '预览：四角图.pdf')
  await first.evaluate(el => el.scrollIntoView({ block: 'center' }))
  const start = await main.evaluate(el => el.scrollTop)
  assert.ok(start > 0)
  await first.click()
  const panel = page.locator('dialog.file-preview')
  assert.equal(await panel.evaluate(el => el.matches(':modal')), false)
  await zoomIn(page, false)
  await drag(page, 135, -95)
  const base = await position(page)
  assert.ok(base.cx > .52 && base.cy < .48)
  const checkCenter = async () => {
    await settled(page)
    const p = await position(page)
    assert.ok(Math.abs(p.cx - base.cx) < .004 && Math.abs(p.cy - base.cy) < .004, JSON.stringify([p, base]))
  }
  await button(page, '放大图片').click()
  await checkCenter()
  await button(page, '缩小图片').click()
  await checkCenter()
  const handle = await panel.getByRole('separator').boundingBox()
  await page.mouse.move(handle.x + 4, handle.y + 10)
  await page.mouse.down()
  await page.mouse.move(handle.x - 86, handle.y + 10, { steps: 6 })
  await page.mouse.up()
  assert.ok((await panel.boundingBox()).x < handle.x - 70)
  await checkCenter()
  await button(page, '展开预览').click()
  await checkCenter()
  await button(page, '收起预览').click()
  await checkCenter()
  await frame(page).focus()
  await page.keyboard.press('ArrowDown')
  await page.waitForFunction(y => document.querySelector('.zoom-frame').scrollTop > y, base.y + 10)
  const box = await frame(page).boundingBox()
  await page.mouse.move(box.x + 90, box.y + 90)
  await page.mouse.down()
  assert.equal(await frame(page).getAttribute('data-dragging'), 'true')
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await page.mouse.up()
  assert.equal(await frame(page).getAttribute('data-dragging'), null)
  await second.click()
  await page.locator('canvas').waitFor({ state: 'visible' })
  assert.equal(await page.locator('.zoom-sheet img').count(), 0)
  assert.equal((await position(page)).maxY, 0)
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'detached' })
  assert.equal(await page.getByLabel('搜索资料').inputValue(), '四角')
  assert.ok(await second.evaluate(el => el === document.activeElement))
  assert.equal(await main.evaluate(el => el.scrollTop), start)
})

test('窄屏深色抽屉、单指平移和取消、恢复适应窗口', async t => {
  const { page, context } = await profile(t, 390)
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  const cdp = await context.newCDPSession(page)
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true })
  await setup(page)
  await button(page, '预览：四角图.png').click()
  assert.equal(await page.locator('dialog.file-preview:modal').count(), 1)
  await zoomIn(page, false)
  const box = await frame(page).boundingBox()
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', {
    type, touchPoints: x ? [{ x: box.x + x, y: box.y + y }] : [],
  })
  for (const end of ['touchEnd', 'touchCancel']) {
    const before = await position(page)
    await touch('touchStart', 180, 240)
    await touch('touchMove', 95, 145)
    await touch(end)
    await settled(page)
    const after = await position(page)
    assert.ok(after.x > before.x + 70 && after.y > before.y + 80)
    assert.equal(await frame(page).getAttribute('data-dragging'), null)
  }
  await button(page, '适应窗口').click()
  await settled(page)
  const fit = await position(page)
  assert.equal(fit.maxX + fit.maxY, 0)
  const image = await page.locator('.zoom-sheet img').boundingBox()
  assert.ok(Math.abs(image.y + image.height / 2 - box.y - box.height / 2) < 1)
  await button(page, '关闭预览').click()
})
