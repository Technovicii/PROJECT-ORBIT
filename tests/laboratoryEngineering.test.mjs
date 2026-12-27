import assert from 'node:assert/strict'
import test from 'node:test'
import { convertLengthPower, MAX_STAGES, shaft, spurGear, train } from '../src/laboratory/tools/engineering/mechanics.ts'

const near=(actual,expected,rel=3e-14)=>assert.ok(Math.abs(actual/expected-1)<=rel, actual+' vs '+expected)
test('标准外齿轮尺寸、角度、模数的线性比例；零变位仅几何计算',()=>{
  const g=spurGear(2,20,20)
  assert.deepEqual([g.d,g.da,g.df],[40,44,35])
  near(g.db,37.58770483143634);near(g.p,2*Math.PI)
  for(const m of [.125,1,13,100]) for(const z of [3,12,60,253]) for(const a of [12,17.5,30,60]){
    const r=spurGear(m,z,a)
    near(r.da-r.d,2*m);near(r.d-r.df,2.5*m);near(r.db/r.d,Math.cos(a*Math.PI/180));near(r.p,Math.PI*m)
  }
})
test('正根圆、齿数、角度和有限值边界；拒绝下溢或单位错误',()=>{
  for(const bad of [0,-1,Infinity,NaN,1e9]) assert.throws(()=>spurGear(bad,20,20))
  for(const z of [0,1,2,2.1,10.2,1e7,NaN,Infinity]) assert.throws(()=>spurGear(2,z,20))
  for(const a of [0,90,91,NaN,Infinity,-20]) assert.throws(()=>spurGear(2,20,a))
  for(const power of [0,5,NaN,1.2]) assert.throws(()=>convertLengthPower(100,'mm','cm',power))
  for(const unit of ['kg','mm²','bad']) assert.throws(()=>convertLengthPower(1,'mm',unit,1))
  assert.throws(()=>convertLengthPower(Number.MIN_VALUE,'mm','m',4))
  assert.throws(()=>convertLengthPower(Number.MAX_VALUE,'m','mm',4))
})
test('多级速度比的定义与级序、转向；按啮合次数计数',()=>{
  const example=[{driver:20,driven:40},{driver:15,driven:45}]
  assert.deepEqual(train(example,1200),{ratios:[2,3],ratio:6,output:200,same:true})
  assert.deepEqual(train([{driver:30,driven:10}],2400),{ratios:[1/3],ratio:1/3,output:7200,same:false})
  const idler=train([{driver:18,driven:73},{driver:73,driven:36}],1200)
  near(idler.ratio,2);near(idler.output,600);assert.equal(idler.same,true)
  for(let n=1;n<=MAX_STAGES;n++){
    const r=train(Array.from({length:n},()=>({driver:1,driven:2})),4096)
    assert.equal(r.ratio,2**n);assert.equal(r.same,n%2===0);assert.equal(r.output,4096/(2**n))
  }
})
test('传动级数与齿数有界，禁止空组、无穷、零速及不可表示的结果',()=>{
  const p={driver:20,driven:40}
  for(const r of [NaN,0,-1,1e10,Infinity]) assert.throws(()=>train([p],r))
  for(const pairs of [[],Array(MAX_STAGES+1).fill(p),[{driver:0,driven:10}],[{driver:12,driven:1.5}],[{driver:1e7,driven:1}]]) assert.throws(()=>train(pairs,100))
  assert.throws(()=>train(Array(MAX_STAGES).fill({driver:1,driven:1e6}),1e-300))
})
test('实心轴和空心轴：A、I、J、W 的解析值、环面积差与薄环稳定性',()=>{
  const s=shaft(20,0)
  near(s.area,100*Math.PI);near(s.J,5000*Math.PI);near(s.I,2500*Math.PI);near(s.W,250*Math.PI)
  const h=shaft(20,10)
  near(h.area,75*Math.PI);near(h.J,4687.5*Math.PI);near(h.I,h.J/2);near(h.W,h.I/10)
  // Integer inputs, near-identical diameters. Compare against exact independent BigInt powers.
  const D=100_000_000n,d=D-1n,thin=shaft(Number(D),Number(d))
  near(thin.area,Math.PI*Number(D**2n-d**2n)/4)
  near(thin.J,Math.PI*Number(D**4n-d**4n)/32)
  for(const [outer,inner] of [[20,20],[20,21],[20,-1],[0,0],[Infinity,0],[20,NaN],[1e-301,0]]) assert.throws(()=>shaft(outer,inner))
})
test('四种长度单位的二/三/四次幂；转换往返不改变实际尺寸',()=>{
  const src=shaft(20,7)
  for(const unit of ['mm','cm','m','in']){
    const scaled=shaft(convertLengthPower(20,'mm',unit,1),convertLengthPower(7,'mm',unit,1))
    for(const [key,p] of [['area',2],['W',3],['I',4],['J',4]]){
      const dest=convertLengthPower(src[key],'mm',unit,p)
      near(scaled[key],dest);near(convertLengthPower(dest,unit,'mm',p),src[key])
    }
  }
  near(convertLengthPower(1,'in','mm',4),25.4**4)
})
