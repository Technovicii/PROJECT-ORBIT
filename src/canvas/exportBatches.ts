import type { DrawInstruction } from './exportScene.ts'
import type { WorldBounds } from './nodeGeometry.ts'
import { unionBounds } from './selectionHit.ts'
export type PaintBatch={ops:DrawInstruction[];box:Readonly<WorldBounds>;opacity:number}
/** A translucent ordinary edge and its arrows (or its backing and label)
 * are one painted layer. Group only adjacent instructions with the same
 * ephemeral batch number. Legacy opaque command order is unchanged. */
export function *paintBatches(commands:readonly DrawInstruction[]):Generator<PaintBatch>{
  for(let i=0;i<commands.length;){
    const first=commands[i++],ops=[first]
    let box:WorldBounds=first.bounds
    if(first.batchId!==undefined)while(i<commands.length&&commands[i].batchId===first.batchId){
      const next=commands[i++];ops.push(next);box=unionBounds(box,next.bounds)
    }
    yield {ops,box,opacity:first.batchOpacity??1}
  }
}
