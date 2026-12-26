import { buildExportScene,type ExportScope,type ExportSnapshot } from './exportScene.ts'
self.onmessage=(e:MessageEvent<{snapshot:ExportSnapshot;scope:ExportScope}>)=>{
  try{self.postMessage({scene:buildExportScene(e.data.snapshot,e.data.scope)})}
  catch(error){self.postMessage({error:error instanceof Error?error.message:'无法生成导出指令。'})}
}
