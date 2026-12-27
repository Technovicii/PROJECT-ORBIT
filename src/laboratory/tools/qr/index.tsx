import type { ToolProps } from '../../runtime'
import Generate from './Generate'
import Scan from './Scan.tsx'
import './qr.css'

export default function QrTool({tab}:ToolProps) {
  return tab==='scan' ? <Scan/> : <Generate/>
}
