import type {SelectionIndex,SelectionKey} from './selectionGeometry.ts'
import {orderEdges,type EdgeChange} from './edges.ts'
import {orderNodes,type NodeChange} from './nodes.ts'
import type {GroupChange} from './groups.ts'
import type {SceneMutation} from './storage.ts'
/** Reordering a mixed selection retains the internal order in each rendering
 * partition. Only the chosen records receive a new z; locked neighbours keep
 * every byte. One scene transaction covers the whole menu action. */
export function menuLayers(idx:SelectionIndex,keys:readonly SelectionKey[],op:'lock'|'front'|'back',directNode?:string):SceneMutation{
 const changes:NodeChange[]=[],edgeChanges:EdgeChange[]=[],groupChanges:GroupChange[]=[]
 const ns=new Set<string>(),es=new Set<string>(),gs=new Set<string>()
 for(const k of keys){
   const u=idx.units.get(k)
   if(!u||u.locked)throw new Error('选区包含失效或锁定图层，未修改任何对象。')
   if(directNode&&keys.length===1&&k.startsWith('node:'))ns.add(directNode)
   else if(op==='lock'){
     if(k.startsWith('node:'))ns.add(k.slice(5));else if(k.startsWith('edge:'))es.add(k.slice(5));else gs.add(k.slice(6))
   }else{u.nodeIds.forEach(id=>ns.add(id));u.edgeIds.forEach(id=>es.add(id))}
 }
 for(const id of ns)if(idx.lockedNodeIds.has(id)||!idx.nodeMap.has(id))throw new Error('选区内有锁定对象。')
 for(const id of es)if(idx.lockedEdgeIds.has(id)||!idx.edgeMap.has(id))throw new Error('选区内有锁定连线。')
 if(op==='lock'){
   ns.forEach(id=>{const before=idx.nodeMap.get(id)!;changes.push({before,after:{...before,locked:true}})})
   es.forEach(id=>{const before=idx.edgeMap.get(id)!;edgeChanges.push({before,after:{...before,locked:true}})})
   gs.forEach(id=>{const before=idx.groupMap.get(id);if(!before||before.locked)throw new Error('编组不可修改。');groupChanges.push({before,after:{...before,locked:true}})})
 }else{
   function reorder<T extends {id:string;z?:number}>(items:T[],ids:Set<string>,push:(n:T,z:number)=>void){
     const chosen=items.filter(r=>ids.has(r.id)),other=items.filter(r=>!ids.has(r.id))
     if(!chosen.length||!other.length)return
     if((op==='front'?items.slice(-chosen.length):items.slice(0,chosen.length)).every(r=>ids.has(r.id)))return
     const start=op==='front'?(other.at(-1)!.z??0)+1:(other[0].z??0)-chosen.length
     if(!Number.isSafeInteger(start)||!Number.isSafeInteger(start+chosen.length-1))throw new Error('图层顺序达到上限，未修改选区。')
     chosen.forEach((r,i)=>{if(r.z!==start+i)push(r,start+i)})
   }
   reorder([...idx.nodeMap.values()].sort(orderNodes),ns,(before,z)=>changes.push({before,after:{...before,z}}))
   reorder([...idx.edgeMap.values()].sort(orderEdges),es,(before,z)=>edgeChanges.push({before,after:{...before,z}}))
 }
 return {changes,edgeChanges,groupChanges}
}
