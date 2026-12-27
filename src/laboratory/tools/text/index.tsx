import type {ToolProps} from '../../runtime'
import CleanText from './CleanText'
import JsonTool from './JsonTool'
import TextDiff from './TextDiff'
import FindReplace from './FindReplace'
import '../math/fields.css'
import './text.css'
export default function TextTool({tab}:ToolProps){return tab==='replace'?<FindReplace/>:tab==='diff'?<TextDiff/>:tab==='json'?<JsonTool/>:<CleanText/>}
