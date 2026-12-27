import type { Artwork } from './artwork'
export default function QrDrawing({a}:{a:Artwork}) {
  const {pixels:p,to,fg,bg,normal,protect,stamp,logo,boxAt:q,boxSide:n,rounded}=a
  return <svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="生成的二维码" width={p} height={p} viewBox={`0 0 ${p} ${p}`}>
    <defs>{to&&<linearGradient id="qrG" gradientUnits="userSpaceOnUse" x2={p} y2={p}><stop stopColor={fg}/><stop offset="1" stopColor={to}/></linearGradient>}
      {logo&&<clipPath id="qrL"><path d={stamp}/></clipPath>}</defs>
    <rect width={p} height={p} fill={bg}/><path fill={to?'url(#qrG)':fg} d={normal} shapeRendering={rounded?'geometricPrecision':'crispEdges'}/>
    {protect&&<path fill={fg} d={protect} shapeRendering="crispEdges"/>}
    {logo&&<g clipPath="url(#qrL)"><rect x={q} y={q} width={n} height={n} fill={bg}/><image x={q} y={q} width={n} height={n} href={logo}/></g>}
  </svg>
}
