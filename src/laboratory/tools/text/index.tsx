import type {ToolProps} from '../../runtime'
import CleanText from './CleanText'
import JsonTool from './JsonTool'
import TextDiff from './TextDiff'
import '../math/fields.css'
import './text.css'
export default function TextTool({tab}:ToolProps){return tab==='diff'?<TextDiff/>:tab==='json'?<JsonTool/>:<CleanText/>}
