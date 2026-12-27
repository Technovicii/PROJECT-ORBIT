import {computePlot,type PlotRequest} from './model'
self.onmessage=(e:MessageEvent<{id:number;request:PlotRequest}>)=>{
  try{self.postMessage({id:e.data.id,result:computePlot(e.data.request)})}
  catch(err){self.postMessage({id:e.data.id,error:err instanceof Error?err.message:'绘图计算失败。'})}
}
