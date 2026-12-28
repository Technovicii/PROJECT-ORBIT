// Bounded marching squares in world coordinates. Never extrapolate a contour through
// an undefined corner. Confirm edge roots by decreasing residual, not sign alone.
import type {Point,Quality,View} from './model.ts'
type Sample={paths:Point[][];limited:boolean;note?:string}
export function sampleContour(field:(x:number,y:number)=>number,v:View,min:number,max:number,quality:Quality,quick:boolean,budget:()=>boolean):Sample {
  const paths:Point[][]=[],left=Math.max(min,v.left),right=Math.min(max,v.right)
  if(!(right>left))return {paths,limited:false,note:'当前视图与取样区间没有重叠。'}
  const longest=quick?24:quality==='high'?96:quality==='low'?40:68
  const width=v.width*(right-left)/(v.right-v.left),scale=longest/Math.max(width,v.height)
  const nx=Math.max(2,Math.round(width*scale)),ny=Math.max(2,Math.round(v.height*scale)),stride=nx+1
  const data=new Float64Array(stride*(ny+1)),dx=(right-left)/nx,dy=(v.top-v.bottom)/ny
  let limited=false,finiteCount=0,allZero=true
  function get(x:number,y:number){
    if(!budget()){limited=true;return NaN}
    return field(x,y)
  }
  for(let j=0;j<=ny;j++)for(let i=0;i<=nx;i++){
    const n=get(left+dx*i,v.bottom+dy*j)
    if(limited)return {paths,limited}
    data[j*stride+i]=n
    if(Number.isFinite(n)){finiteCount++;if(n!==0)allZero=false}
  }
  if(!finiteCount||allZero)return {paths,limited,note:finiteCount?'取样点均满足等式，无法确定单一等值线。':'当前区域没有有限实数值。'}
  const edges=new Map<number,Point|null>()
  // Monotone local refinement + strict decrease filters poles (e.g. 1/(x-a)).
  function intersect(a:number,b:number):Point|null {
    const key=2*Math.min(a,b)+(Math.abs(b-a)===1?0:1)
    if(edges.has(key))return edges.get(key)!
    const av=data[a],bv=data[b],ax=left+(a%stride)*dx,ay=v.bottom+Math.floor(a/stride)*dy
    const bx=left+(b%stride)*dx,by=v.bottom+Math.floor(b/stride)*dy
    const point=(t:number):Point=>[ax+(bx-ax)*t,ay+(by-ay)*t]
    let result:Point|null=null
    if(av===0)result=point(0)
    else if(bv===0)result=point(1)
    else{
      let lo=0,hi=1,flo=av,fhi=bv,best=Math.min(Math.abs(av),Math.abs(bv)),bestT=NaN
      const target=best*.07
      for(let k=0;k<9;k++){
        const mag=Math.max(Math.abs(flo),Math.abs(fhi)),ratio=(flo/mag)/((flo/mag)-(fhi/mag))
        const t=lo+(hi-lo)*(k%2===0?ratio:.5)
        const p=point(t),f=get(p[0],p[1]);if(!Number.isFinite(f))break
        if(f===0||Math.abs(f)<=target){result=p;break}
        if(Math.abs(f)<best){best=Math.abs(f);bestT=t}
        if(Math.sign(f)===Math.sign(flo)){lo=t;flo=f}else{hi=t;fhi=f}
      }
      if(!result&&Number.isFinite(bestT)&&best<=target*3)result=point(bestT)
    }
    edges.set(key,result);return result
  }
  for(let j=0;j<ny&&!limited;j++)for(let i=0;i<nx&&!limited;i++){
    const a=j*stride+i,b=a+1,d=a+stride,c=d+1
    const indices=[a,b,c,d],vals=[data[a],data[b],data[c],data[d]]
    if(!vals.every(Number.isFinite))continue
    const crossings:number[]=[]
    for(let side=0;side<4;side++)if((vals[side]<0)!==(vals[(side+1)%4]<0))crossings.push(side)
    const segment=(u:number,w:number)=>{
      const p=intersect(indices[u],indices[(u+1)%4]),q=intersect(indices[w],indices[(w+1)%4])
      if(p&&q&&(p[0]!==q[0]||p[1]!==q[1]))paths.push([p,q])
    }
    if(crossings.length===2)segment(crossings[0],crossings[1])
    else if(crossings.length===4){
      // Ambiguous checkerboard cell: use the real field at its center.
      const middle=get(left+(i+.5)*dx,v.bottom+(j+.5)*dy);if(!Number.isFinite(middle))continue
      if((middle<0)===(vals[0]<0)){segment(0,1);segment(2,3)}
      else{segment(0,3);segment(1,2)}
    }
  }
  return {paths,limited,note:paths.length||limited?undefined:'当前范围和网格未发现可靠的等值线；可缩放或调整质量。'}
}
