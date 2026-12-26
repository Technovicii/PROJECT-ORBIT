import test from 'node:test'
import assert from 'node:assert/strict'
import {positionEdgeBar} from '../src/canvas/edgeBarPosition.ts'
const safe=(anchor,ends,size,bar)=>{
 const r=positionEdgeBar(anchor,ends,size,bar)
 assert.ok(r.left>=0&&r.top>=0&&r.left+bar.width<=size.width&&r.top+bar.height<=size.height)
 for(const p of [anchor,...ends])assert.ok(p.x<=r.left-24||p.x>=r.left+bar.width+24||p.y<=r.top-24||p.y>=r.top+bar.height+24,JSON.stringify({p,r,bar}))
 assert.deepEqual(positionEdgeBar(anchor,ends,size,bar),r)
 return r
}
test('连线浮条避让两端触控区及中点，在 1440px、320px、屏边和重新测量后均可访问',()=>{
 const desktop={width:1440,height:828},bar={width:233,height:44}
 const anchor={x:665,y:115},ends=[{x:570,y:135},{x:760,y:94}]
 const r=safe(anchor,ends,desktop,bar)
 assert.notDeepEqual(r,{left:565,top:68})
 // Preserve the previous familiar position when the actual bar fits safely.
 assert.deepEqual(safe({x:410,y:425},[{x:300,y:425},{x:520,y:425}],desktop,{width:233,height:32}),{left:310,top:361})
 const narrow={width:320,height:640}
 safe({x:160,y:160},[{x:40,y:80},{x:270,y:220}],narrow,{width:265,height:52})
 safe({x:160,y:160},[{x:40,y:80},{x:270,y:220}],narrow,{width:275,height:96})
 safe({x:314,y:44},[{x:20,y:40},{x:312,y:42}],narrow,{width:265,height:52})
 safe({x:2,y:639},[{x:-200,y:640},{x:0,y:610}],narrow,{width:265,height:52})
 // A window smaller than the toolbar still keeps the upper-left reachable.
 assert.deepEqual(positionEdgeBar(anchor,ends,{width:100,height:44},{width:265,height:52}),{left:0,top:0})
})
