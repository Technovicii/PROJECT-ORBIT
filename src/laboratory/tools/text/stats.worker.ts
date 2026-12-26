import {textStats} from './textModel'
self.onmessage = ({data}: MessageEvent<string>) => {
  try { self.postMessage({value:textStats(data)}) }
  catch { self.postMessage({error:'文本统计未完成，请分段后重试。'}) }
}
