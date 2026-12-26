import test from 'node:test'
import assert from 'node:assert/strict'
import {clampFloat} from '../src/canvas/focusGeometry.ts'
test('专注模式浮栏按真实宽高夹紧，拖出/窗口缩小/超宽时仍可找回',()=>{
 const desktop={width:1440,height:900},bar={width:630,height:96}
 assert.deepEqual(clampFloat({x:99999,y:-100},desktop,bar),{x:802,y:8})
 assert.deepEqual(clampFloat({x:20,y:30},desktop,bar),{x:20,y:30})
 assert.deepEqual(clampFloat({x:802,y:804},{width:320,height:720},{width:304,height:175}),{x:8,y:537})
 assert.deepEqual(clampFloat({x:20,y:20},{width:100,height:100},{width:130,height:120}),{x:0,y:0})
 assert.deepEqual(clampFloat({x:NaN,y:Infinity},desktop,bar),{x:8,y:8})
})
