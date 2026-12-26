import assert from 'node:assert/strict'
import test from 'node:test'
import { CanvasError, defaultView, normalizedTitle, validView } from '../src/canvas/model.ts'
import { createViewQueue } from '../src/canvas/viewQueue.ts'

const view = n => ({ cx: n, cy: -n, scale: 1 })
const settle = () => new Promise(resolve => setImmediate(resolve))

test('标题按 Unicode 字符校验、不截断；非法视角不能污染当前位置', () => {
  assert.equal(normalizedTitle('  🧭 图  '), '🧭 图')
  assert.equal(normalizedTitle('🧭'.repeat(120)).length, 240)
  for (const title of [null, '  ', '🧭'.repeat(121)]) assert.throws(() => normalizedTitle(title), CanvasError)
  for (const v of [null, {}, { ...defaultView(), cx: NaN }, { ...defaultView(), cy: Infinity },
    { ...defaultView(), scale: 0 }, { ...defaultView(), scale: 4.01 }]) assert.equal(validView(v), false)
  for (const scale of [.1, 1, 4]) assert.equal(validView({ cx: -999999, cy: 4000000, scale }), true)
})

test('长手势有最长等待；最后一次进入静默时防抖，卸载不再调度', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let n = 0; const writes = [], statuses = []
  const queue = createViewQueue(() => ++n, async (v, seq) => { writes.push([v.cx, seq]); return true }, s => statuses.push(s))
  for (let i = 1; i <= 15; i++) { queue.update(view(i)); t.mock.timers.tick(100); await settle() }
  assert.deepEqual(writes, [[15, 15]])
  queue.update(view(16)); queue.update(view(17))
  t.mock.timers.tick(299); await settle(); assert.equal(writes.length, 1)
  t.mock.timers.tick(1); await settle()
  assert.deepEqual(writes, [[15,15], [17,17]]); assert.equal(queue.dirty(), false)
  assert.deepEqual(statuses, ['saving','saved','saving','saved'])
  queue.update(view(18)); queue.dispose(); t.mock.timers.tick(5000); await settle()
  assert.equal(writes.length, 2)
})

test('慢回执仅确认自身：并发 flush 和更新串行合并，不提前标已保存', async () => {
  let n = 0; const writes = [], resolve = [], statuses = []
  const q = createViewQueue(() => ++n, (v, seq) => {
    writes.push([v.cx, seq]); return new Promise(ok => resolve.push(ok))
  }, s => statuses.push(s))
  q.update(view(1)); const one = q.flush(); await settle()
  q.update(view(2)); q.update(view(3)); const two = q.flush(); await settle()
  assert.equal(writes.length, 1); assert.equal(q.dirty(), true)
  resolve.shift()(true); await settle()
  assert.deepEqual(writes, [[1,1],[3,3]]); assert.deepEqual(statuses, ['saving'])
  resolve.shift()(true); assert.deepEqual(await Promise.all([one,two]), [true,true])
  assert.deepEqual(statuses, ['saving','saved']); assert.equal(q.dirty(), false)
  q.dispose()
})

test('失败保留快照，重试沿用首次交互时间；外页较新位置不会被写回', async () => {
  let n = 0; const writes = [], statuses = []
  const q = createViewQueue(() => ++n, async (v, seq) => {
    writes.push([v.cx,seq]); if (writes.length === 1) throw Error('synthetic quota')
    return false
  }, (s, reason) => statuses.push([s, reason && String(reason)]))
  q.update(view(2))
  assert.equal(await q.flush(), false); assert.equal(q.dirty(), true)
  assert.throws(() => q.update({ ...view(3), scale: 0 }), CanvasError)
  assert.equal(await q.flush(), true); assert.deepEqual(writes, [[2,1],[2,1]])
  assert.deepEqual(statuses.map(s => s[0]), ['saving','failed','saving','saved'])
  assert.match(statuses.at(-1)[1], /较新/); assert.equal(q.dirty(), false)
  q.dispose()
})

test('生命周期结束在 flush 排队与写事务启动之间：旧回调不再发起写入', async () => {
  const writes=[], statuses=[]
  const queue=createViewQueue(()=>1, async v=>{writes.push(v);return true}, s=>statuses.push(s))
  queue.update(view(9))
  const flush=queue.flush()
  queue.dispose()
  assert.equal(await flush, false)
  assert.deepEqual(writes, [])
  assert.deepEqual(statuses, ['saving'])
})
