import test from 'node:test'
import assert from 'node:assert/strict'
import {
  INITIAL_VIEW, MIN_SCALE, MAX_SCALE, localPoint, panBy, pinchView, usableView,
  screenToWorld, worldToScreen, visibleBounds, zoomAt, gridMetrics, worldTransform, wheelMotion,
} from '../src/canvas/viewport.ts'

const size = { width: 793.5, height: 412.25 }
const near = (a, b, e = 0.000001) => assert.ok(Math.abs(a - b) <= e, `${a} != ${b} (+/-${e})`)
const samePoint = (a, b) => { near(a.x, b.x); near(a.y, b.y) }
const wheel = (opts = {}) => ({ deltaX: 0, deltaY: 0, deltaMode: 0, ctrlKey: false, shiftKey: false, ...opts })

test('容器偏移只扣一次：正负坐标与 10%、100%、400% 皆可往返', () => {
  const local = localPoint({ x: 708.5, y: 421.25 }, { left: 202.75, top: 87.5 })
  samePoint(local, { x: 505.75, y: 333.75 })
  for (const scale of [0.1, 1, 4]) for (const cx of [-5723.125, 0, 82173.375]) {
    const v = { cx, cy: -cx / 3, scale }
    samePoint(worldToScreen(screenToWorld(local, v, size), v, size), local)
    const p = { x: -472.625, y: 2189.25 }
    samePoint(screenToWorld(worldToScreen(p, v, size), v, size), p)
    const b = visibleBounds(v, size)
    near(b.right - b.left, size.width / scale); near(b.bottom - b.top, size.height / scale)
    near((b.left + b.right) / 2, cx)
    samePoint(worldToScreen({ x: cx, y: v.cy }, v, { width: 320, height: 628 }), { x: 160, y: 314 })
  }
})

test('大范围平移后按固定锚点连续缩放，限幅后仍维持锚点', () => {
  const a = { x: 127.75, y: 311.25 }, start = panBy(INITIAL_VIEW, { x: -8.125e6, y: 5.625e6 })
  const world = screenToWorld(a, start, size)
  let view = start
  for (let i = 0; i < 800; i++) {
    view = zoomAt(view, size, a, i % 2 === 0 ? 1.25 : 0.8)
    samePoint(worldToScreen(world, view, size), a)
  }
  near(view.scale, start.scale); near(view.cx, start.cx); near(view.cy, start.cy)
  for (const [factor, expected] of [[0.00001, MIN_SCALE], [200, MAX_SCALE]]) {
    const clamped = zoomAt(view, size, a, factor)
    near(clamped.scale, expected); samePoint(worldToScreen(world, clamped, size), a)
  }
  const center = { x: size.width / 2, y: size.height / 2 }
  assert.deepEqual(zoomAt(view, size, center, 1.5), { ...view, scale: 1.5 })
})

test('两指缩放随中点平移，减少到单指后从当前位置接续', () => {
  const a = { x: 40, y: 64 }, b = { x: 160, y: 64 }
  const c = { x: 52, y: 80 }, d = { x: 292, y: 80 }
  const view = { cx: -872.5, cy: 412.25, scale: 1.5 }
  const world = screenToWorld({ x: 100, y: 64 }, view, size)
  const doubled = pinchView(view, size, a, b, c, d)
  near(doubled.scale, 3)
  samePoint(worldToScreen(world, doubled, size), { x: 172, y: 80 })
  samePoint(worldToScreen(world, panBy(doubled, { x: -12, y: 15 }), size), { x: 160, y: 95 })
  const coincident = pinchView(view, size, a, a, b, b)
  near(coincident.scale, view.scale); near(coincident.cx, view.cx - 120 / view.scale)
})

test('点阵随世界原点重复，跨越负数时连续，远景保持可读点距', () => {
  for (let exp = -30; exp <= 20; exp++) {
    const scale = Math.max(0.1, Math.min(4, 2 ** (exp / 10)))
    for (const cx of [-5e6, -137.5, 0, 137.5, 8e6]) {
      const view = { cx, cy: -cx, scale }, grid = gridMetrics(view, size)
      assert.ok(grid.spacing >= 16 - 1e-9 && grid.spacing < 32 + 1e-9)
      assert.ok(grid.x >= 0 && grid.x < grid.spacing && grid.y >= 0 && grid.y < grid.spacing)
      for (const n of [-17, 0, 9]) {
        const p = worldToScreen({ x: n * grid.worldStep, y: -n * grid.worldStep }, view, size)
        near((p.x - grid.x) / grid.spacing, Math.round((p.x - grid.x) / grid.spacing))
        near((p.y - grid.y) / grid.spacing, Math.round((p.y - grid.y) / grid.spacing))
      }
    }
  }
  assert.equal(worldTransform(INITIAL_VIEW, size), 'matrix(1,0,0,1,396.75,206.125)')
})

test('数值错误、零尺寸与非法视图不会制造 NaN / Infinity 变换', () => {
  const p = { x: 0, y: 0 }, zero = { width: 0, height: 12 }
  for (const v of [{ cx: NaN, cy: 0, scale: 1 }, { cx: 0, cy: Infinity, scale: 1 },
    { cx: 0, cy: 0, scale: 0 }, { cx: 1e308, cy: 0, scale: 4 }, { cx: 0, cy: 0, scale: 4.01 }]) {
    assert.equal(usableView(v), false)
    assert.equal(worldToScreen(p, v, size), null); assert.equal(screenToWorld(p, v, size), null)
  }
  assert.equal(visibleBounds(INITIAL_VIEW, zero), null); assert.equal(gridMetrics(INITIAL_VIEW, zero), null)
  assert.equal(worldTransform(INITIAL_VIEW, zero), 'none')
  assert.equal(localPoint({ x: NaN, y: 0 }, { left: 0, top: 0 }), null)
  for (const factor of [NaN, Infinity, 0, -1]) assert.equal(zoomAt(INITIAL_VIEW, size, p, factor), INITIAL_VIEW)
  assert.equal(zoomAt(INITIAL_VIEW, zero, p, 2), INITIAL_VIEW)
  assert.equal(panBy(INITIAL_VIEW, { x: 0, y: Infinity }), INITIAL_VIEW)
})

test('轮事件按行/页归一化，细颗粒平移；Shift 可强制平移，Ctrl 可强制缩放', () => {
  const pixel = wheelMotion(wheel({ deltaY: 96 }), size)
  const line = wheelMotion(wheel({ deltaMode: 1, deltaY: 6 }), size)
  near(pixel.factor, line.factor); assert.ok(line.factor < 1)
  assert.ok(wheelMotion(wheel({ deltaMode: 2, deltaY: -1 }), size).factor > 1)
  assert.deepEqual(wheelMotion(wheel({ deltaY: 12.25, deltaX: -10 }), size), { pan: { x: 10, y: -12.25 } })
  assert.deepEqual(wheelMotion(wheel({ deltaY: 96, shiftKey: true }), size), { pan: { x: -96, y: 0 } })
  assert.ok(wheelMotion(wheel({ deltaY: 5, ctrlKey: true }), size).factor < 1)
  assert.equal(wheelMotion(wheel({ deltaX: NaN }), size), null)
  assert.equal(wheelMotion(wheel(), size), null)
})
