import type { ToolProps } from '../../runtime'
import Generate from './Generate'
import QrScanner from './QrScanner'
import './qr.css'

export default function QrTool({tab}:ToolProps) {
  return tab==='scan' ? <QrScanner/> : <Generate/>
}
