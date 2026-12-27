import { convert } from '../math/units.ts'

export const lengthUnits = ['mm', 'cm', 'm', 'in'] as const
export type LengthUnit = typeof lengthUnits[number]
export type Power = 1 | 2 | 3 | 4
export const powerLabel = ['', '', '²', '³', '⁴'] as const
export const MAX_STAGES = 12

/** Apply the existing length scale to an area, section modulus or area moment. */
export function convertLengthPower(value: number, from: LengthUnit, to: LengthUnit, power: Power): number {
  if (!lengthUnits.includes(from) || !lengthUnits.includes(to) || ![1,2,3,4].includes(power) || !Number.isFinite(value))
    throw new Error('无效的长度单位、幂次或数值。')
  const result = value * convert('长度', from, to, 1) ** power
  if (!Number.isFinite(result) || (result === 0 && value !== 0)) throw new Error('换算结果超出可表示范围。')
  return result
}

function range(value: number, name: string, max: number, min = 0, exclusive = true) {
  if (!Number.isFinite(value) || (exclusive ? value <= min : value < min) || value > max)
    throw new Error(name + '须' + (exclusive ? '大于' : '不小于') + min + '，且不超过' + max + '。')
}
function tooth(value: number, name: string) {
  if (!Number.isSafeInteger(value) || value < 1 || value > 1_000_000)
    throw new Error(name + '须为 1–1000000 的正整数。')
}
function positiveResults(...values: number[]) {
  if (values.some(v => !(v > 0 && Number.isFinite(v)))) throw new Error('结果超出可表示范围，请检查参数。')
}

/** Full-depth external, zero profile shift, ha*=1, c*=0.25. All lengths in the input unit. */
export function spurGear(module: number, teeth: number, pressureDeg: number) {
  range(module, '模数', 1e8)
  tooth(teeth, '齿数')
  if (teeth < 3) throw new Error('标准全齿高关系要求 z ≥ 3 才有正的齿根圆直径。')
  if (!(Number.isFinite(pressureDeg) && pressureDeg > 0 && pressureDeg < 90)) throw new Error('压力角须在 0° 与 90° 之间（不含端点）。')
  const d = module * teeth, da = module * (teeth + 2), df = module * (teeth - 2.5)
  const db = d * Math.cos(pressureDeg * Math.PI / 180), p = Math.PI * module
  positiveResults(d, da, df, db, p)
  return { d, da, df, db, p }
}

export interface Mesh { driver: number; driven: number }
/** Parallel external fixed-axis meshes; rigid intermediate shafts, all viewed from the same side. */
export function train(stages: Mesh[], rpm: number) {
  range(rpm, '输入转速', 1e9)
  if (!Array.isArray(stages) || stages.length < 1 || stages.length > MAX_STAGES) throw new Error('请输入 1–' + MAX_STAGES + ' 级外啮合齿轮副。')
  const ratios = stages.map(({driver, driven}, index) => {
    tooth(driver, '第 ' + (index + 1) + ' 级主动齿数')
    tooth(driven, '第 ' + (index + 1) + ' 级从动齿数')
    return driven / driver
  })
  const ratio = ratios.reduce((a,b) => a*b, 1), output = rpm / ratio
  positiveResults(ratio, output)
  return {ratios, ratio, output, same: stages.length % 2 === 0}
}

/** Circular annulus, about centroidal axes, without material/loading assumptions. */
export function shaft(outer: number, inner: number) {
  range(outer, '外径', 1e8)
  if (!Number.isFinite(inner) || inner < 0 || inner >= outer) throw new Error('内径须满足 0 ≤ d < D（实心轴取 0）。')
  // Factored differences preserve precision for nearly equal diameters.
  const squareDifference = (outer - inner) * (outer + inner)
  const fourthDifference = squareDifference * (outer * outer + inner * inner)
  const area = Math.PI * squareDifference / 4, I = Math.PI * fourthDifference / 64
  const J = 2 * I, W = I / (outer / 2)
  positiveResults(area, I, J, W)
  return {area, I, J, W}
}
