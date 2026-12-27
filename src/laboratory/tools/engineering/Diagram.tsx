import { useId } from 'react'

export type Kind = 'gear' | 'train' | 'shaft'
export default function Diagram({kind, hollow, diameters}: {kind: Kind; hollow?: number; diameters?: {d:number; da:number; df:number; db:number}}) {
  const id=useId(), validGear=diameters != null, validShaft=hollow != null
  const line=(x1:number,y1:number,x2:number,y2:number, dashed=false)=>
    <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="currentColor" strokeDasharray={dashed?'4 4':undefined}/>
  const wheel=(x:number,y:number,r:number)=> <g>
    <circle cx={x} cy={y} r={r} fill="none" stroke="var(--accent-text)" strokeWidth="2"/>
    <circle cx={x} cy={y} r="3" fill="currentColor"/>
  </g>
  const outerRadius=56
  return <figure className="eng-figure">
    <svg viewBox="0 0 275 150" role="img" aria-labelledby={id}>
      <title id={id}>{kind==='gear'?'标准齿轮四个同心圆尺寸示意':kind==='train'?'一对外齿轮的啮合与转向示意':'外径、内径及截面中心坐标轴示意'}</title>
      {kind==='gear'?<g>
        {([{key:'da',color:'var(--accent-text)',dash:undefined},
          {key:'d',color:'currentColor',dash:'6 3'},
          {key:'df',color:'var(--muted)',dash:'1.5 2'},
          {key:'db',color:'var(--violet)',dash:'8 2 2 2'}] as const).map((item,i)=>
          <g key={item.key}><circle cx="73" cy="75" r={validGear?outerRadius*(diameters[item.key]/diameters.da):[56,48,38,43][i]} fill="none" stroke={item.color} strokeWidth="1.8" strokeDasharray={item.dash}/>
            <line x1="146" y1={43+i*23} x2="164" y2={43+i*23} stroke={item.color} strokeWidth="2.3" strokeDasharray={item.dash}/>
            <text x="170" y={47+i*23}>{['齿顶圆 da','分度圆 d','齿根圆 df','基圆 db'][i]}</text></g>)}
        {line(10,75,137,75,true)}<circle cx="73" cy="75" r="2" fill="currentColor"/>
      </g>:kind==='train'?<g>
        {wheel(83,70,33)}{wheel(167,70,51)}{line(34,70,234,70,true)}
        <text x="62" y="37">↻</text><text x="196" y="26">↺</text>
        <text x="53" y="136">主动 z₁</text><text x="144" y="136">从动 z₂</text>
      </g>:<g>
        <circle cx="92" cy="76" r="51" fill="color-mix(in srgb,var(--accent-text) 15%,var(--surface))" stroke="var(--accent-text)" strokeWidth="2"/>
        {(!validShaft || hollow>0) && <circle cx="92" cy="76" r={validShaft?hollow*51:22} fill="var(--surface)" stroke="var(--muted)" strokeWidth="1.5"/>}
        {line(24,76,163,76,true)}{line(92,11,92,142,true)}<text x="165" y="80">x</text><text x="96" y="16">y</text>
        <circle cx="92" cy="76" r="2.5" fill="currentColor"/>
        {line(41,132,143,132)}{line(41,127,41,137)}{line(143,127,143,137)}
        <text x="86" y="147">D</text>
        <text x="192" y="58">D 外径</text><text x="192" y="82">d 内径</text><text x="192" y="106">⊙ z 轴</text>
      </g>}
    </svg>
    <figcaption>{kind==='gear'?(validGear?'参考圆按当前直径绘制；不绘制齿形。':'输入待校验；当前显示静态示意。'):kind==='train'?'外啮合反向；从同一端观察。图为单级示意，非实际尺寸。':validShaft?(hollow===0?'实心截面，d = 0。':'同心空心截面；孔的大小随内外径比变化。'):'输入待校验；当前显示静态示意。'}</figcaption>
  </figure>
}
