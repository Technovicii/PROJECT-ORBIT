export type Unit = { symbol: string; name: string; scale: number; offset?: number }
type Group = { name: string; units: Unit[] }
const u = (symbol: string, name: string, scale: number, offset = 0): Unit => ({symbol, name, scale, offset})
export const unitGroups: Group[] = [
  { name:'长度', units:[u('m','米',1),u('mm','毫米',.001),u('cm','厘米',.01),u('km','千米',1000),u('in','英寸',.0254),u('ft','英尺',.3048)] },
  { name:'面积', units:[u('m²','平方米',1),u('mm²','平方毫米',1e-6),u('cm²','平方厘米',1e-4),u('ha','公顷',1e4),u('km²','平方千米',1e6)] },
  { name:'体积', units:[u('m³','立方米',1),u('L','升',.001),u('mL','毫升',1e-6),u('cm³','立方厘米',1e-6),u('mm³','立方毫米',1e-9)] },
  { name:'质量', units:[u('kg','千克',1),u('g','克',.001),u('mg','毫克',1e-6),u('t','吨',1000),u('lb','磅',.45359237)] },
  { name:'温度', units:[u('°C','摄氏度',1),u('°F','华氏度',5/9,-32*5/9),u('K','开尔文',1,-273.15)] },
  { name:'角度', units:[u('rad','弧度',1),u('°','度',Math.PI/180),u('rev','周',2*Math.PI)] },
  { name:'速度', units:[u('m/s','米每秒',1),u('km/h','千米每小时',1/3.6),u('mph','英里每小时',.44704)] },
  { name:'力', units:[u('N','牛顿',1),u('kN','千牛',1000),u('kgf','千克力',9.80665),u('lbf','磅力',4.4482216152605)] },
  { name:'压力', units:[u('Pa','帕斯卡',1),u('kPa','千帕',1e3),u('MPa','兆帕',1e6),u('N/mm²','牛顿每平方毫米',1e6),u('bar','巴',1e5)] },
  { name:'扭矩', units:[u('N·m','牛顿米',1),u('N·mm','牛顿毫米',.001),u('kN·m','千牛米',1000),u('lbf·ft','磅力英尺',4.4482216152605*.3048)] },
]
export function convert(group: string, from: string, to: string, value: number): number {
  const units = unitGroups.find(g => g.name === group)?.units
  const a = units?.find(u => u.symbol === from), b = units?.find(u => u.symbol === to)
  if (!a || !b) throw new Error('只能在同一量纲内换算。')
  if (!Number.isFinite(value)) throw new Error('请输入有限数值。')
  const result = (value * a.scale + ((a.offset ?? 0) - (b.offset ?? 0))) / b.scale
  if (!Number.isFinite(result)) throw new Error('数值超出换算范围。')
  return Object.is(result, -0) ? 0 : result
}
export function numericInput(input: string): number {
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(input.trim())) throw new Error('请输入十进制数值，例如 2.5 或 1e3。')
  const n = Number(input)
  if (!Number.isFinite(n)) throw new Error('请输入有限数值。')
  return n
}
