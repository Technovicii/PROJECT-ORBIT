import type {Box,SurfacePair,V3} from './surfaceMesh'
export type Camera3 = {yaw:number; pitch:number; zoom:number; px:number; py:number}
export const HOME3:Camera3={yaw:-.64,pitch:.42,zoom:1,px:0,py:0}
export type Layer3 = {color:string; opacity:number; mesh:SurfacePair}
const clamp=(n:number,a:number,b:number)=>Math.max(a,Math.min(b,n))
export function moveCamera(c:Camera3,turnX=0,turnY=0,panX=0,panY=0,zoom=1):Camera3{
  return {yaw:(c.yaw+turnX)%(2*Math.PI),pitch:clamp(c.pitch+turnY,-1.53,1.53),zoom:clamp(c.zoom*zoom,.2,4.5),
    px:clamp(c.px+panX,-1.2,1.2),py:clamp(c.py+panY,-1.2,1.2)}
}
export function paintSurface(canvas:HTMLCanvasElement,box:Box,cam:Camera3,layers:Layer3[],axes:boolean,grid:boolean,quick:boolean,dark:boolean) {
  const ctx=canvas.getContext('2d');if(!ctx)return false
  const width=canvas.clientWidth,height=canvas.clientHeight
  if(width<1||height<1)return false
  const pixelScale=Math.min(2,devicePixelRatio||1,2048/width,1500/height)
  const w=Math.max(1,Math.round(width*pixelScale)),h=Math.max(1,Math.round(height*pixelScale))
  if(canvas.width!==w)canvas.width=w;if(canvas.height!==h)canvas.height=h
  ctx.setTransform(w/width,0,0,h/height,0,0)
  ctx.globalAlpha=1;ctx.fillStyle=dark?'#172230':'#f8fbfd';ctx.fillRect(0,0,width,height)
  const [x0,x1,y0,y1,z0,z1]=box,span=Math.max(x1-x0,y1-y0,z1-z0)
  const unit=Math.min(width,height)*.64*cam.zoom/span
  const cs=Math.cos(cam.yaw),sn=Math.sin(cam.yaw),ce=Math.cos(cam.pitch),se=Math.sin(cam.pitch)
  const ox=width*(.5+cam.px),oy=height*(.5+cam.py),mx=(x0+x1)/2,my=(y0+y1)/2,mz=(z0+z1)/2
  const proj=(x:number,y:number,z:number):V3=>{
    x-=mx;y-=my;z-=mz;const forward=sn*x+cs*y
    return [ox+unit*(cs*x-sn*y),oy+unit*(se*forward-ce*z),ce*forward+se*z]
  }
  function line(a:V3,b:V3,stroke:string){
    const p=proj(...a),q=proj(...b);ctx!.strokeStyle=stroke;ctx!.beginPath();ctx!.moveTo(p[0],p[1]);ctx!.lineTo(q[0],q[1]);ctx!.stroke()
  }
  if(grid){
    ctx.lineWidth=.85
    for(let i=0;i<=8;i++){
      const x=x0+(x1-x0)*i/8,y=y0+(y1-y0)*i/8
      line([x,y0,z0],[x,y1,z0],dark?'#334557':'#d0dce4')
      line([x0,y,z0],[x1,y,z0],dark?'#334557':'#d0dce4')
    }
  }
  const oxw=clamp(0,x0,x1),oyw=clamp(0,y0,y1),ozw=clamp(0,z0,z1)
  const lines:[V3,V3,string,string][]=[
    [[x0,oyw,ozw],[x1,oyw,ozw],dark?'#ffa1a7':'#ad4954','x'],
    [[oxw,y0,ozw],[oxw,y1,ozw],dark?'#96d9b9':'#397962','y'],
    [[oxw,oyw,z0],[oxw,oyw,z1],dark?'#9dbfee':'#496f9e','z']
  ]
  if(axes){ctx.lineWidth=1.7;for(const [a,b,c] of lines)line(a,b,c)}
  type Face={p:V3;q:V3;r:V3;depth:number;shade:number;layer:number}
  const faces:Face[]=[],ramps:string[][]=[]
  for(const [li,layer] of layers.entries()){
    const n=/^#[0-9a-f]{6}$/i.test(layer.color)?parseInt(layer.color.slice(1),16):0x398ec3
    const rgb=[n>>16,(n>>8)&255,n&255]
    ramps.push(Array.from({length:24},(_,i)=>'rgb('+rgb.map(c=>Math.round(c*(.64+.42*i/23))).map(c=>Math.min(c,255)).join(',')+')'))
    const tr=(quick?layer.mesh.fast:layer.mesh.fine).triangles
    for(let i=0;i+8<tr.length;i+=9){
      const p=proj(tr[i],tr[i+1],tr[i+2]),q=proj(tr[i+3],tr[i+4],tr[i+5]),r=proj(tr[i+6],tr[i+7],tr[i+8])
      if(Math.max(p[0],q[0],r[0])<0||Math.min(p[0],q[0],r[0])>width||Math.max(p[1],q[1],r[1])<0||Math.min(p[1],q[1],r[1])>height)continue
      const ax=tr[i+3]-tr[i],ay=tr[i+4]-tr[i+1],az=tr[i+5]-tr[i+2],bx=tr[i+6]-tr[i],by=tr[i+7]-tr[i+1],bz=tr[i+8]-tr[i+2]
      const nx=ay*bz-az*by,ny=az*bx-ax*bz,nz=ax*by-ay*bx
      const light=Math.abs((-.46*nx-.40*ny+.79*nz)/(Math.hypot(nx,ny,nz)||1))
      faces.push({p,q,r,depth:p[2]+q[2]+r[2],shade:clamp(Math.round(light*23),0,23),layer:li})
    }
  }
  // Painter's ordering is for a teaching preview, not an intersection solver.
  faces.sort((a,b)=>a.depth-b.depth)
  for(const {p,q,r,shade,layer} of faces){
    ctx.fillStyle=ramps[layer][shade];ctx.globalAlpha=layers[layer].opacity
    ctx.beginPath();ctx.moveTo(p[0],p[1]);ctx.lineTo(q[0],q[1]);ctx.lineTo(r[0],r[1]);ctx.closePath();ctx.fill()
    // A subtle mesh edge makes depth/curvature legible without hiding the surface behind it.
    ctx.globalAlpha*=.27;ctx.strokeStyle=ramps[layer][Math.max(0,shade-5)];ctx.lineWidth=.6;ctx.stroke()
  }
  ctx.globalAlpha=1
  if(axes){
    ctx.font='600 13px system-ui,sans-serif'
    for(const [,b,c,label] of lines){const p=proj(...b);ctx.fillStyle=c;ctx.fillText(label,p[0]+5,p[1]-4)}
  }
  return true
}
