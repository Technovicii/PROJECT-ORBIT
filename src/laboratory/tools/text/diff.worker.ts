import {diffLines} from './lineDiff'
self.onmessage = ({data}: MessageEvent<{left:string;right:string;ignore:boolean}>) => {
  try { self.postMessage({result:diffLines(data.left,data.right,data.ignore)}) }
  catch (e) { self.postMessage({error:e instanceof Error ? e.message : '无法比较，请分段重试。'}) }
}
