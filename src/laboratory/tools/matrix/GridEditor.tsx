import {useState, type ClipboardEvent, type KeyboardEvent} from 'react'
import {cellLabel,identity,inputId,lostCells,MAX_CELL,MAX_SIDE,pasteGrid,resize,type Grid,type Slot} from './model'
const sides=Array.from({length:MAX_SIDE},(_,i)=>i+1)
interface Props {slot:Slot;grid:Grid;change:(grid:Grid)=>void;reject:(s:string)=>void}
export function GridEditor({slot,grid,change,reject}:Props) {
  const [active,setActive]=useState<[number,number]|null>(null)
  const m=grid.length,n=grid[0].length
  function dimensions(rows:number,cols:number) {
    const count=lostCells(grid,rows,cols)
    if(count&&!window.confirm(`减小矩阵 ${slot} 将移除 ${count} 个已填写的单元格。继续？`))return
    change(resize(grid,rows,cols))
  }
  function setCell(r:number,c:number,v:string){
    if(v.length>MAX_CELL){reject(cellLabel(slot,r,c)+' 超过 64 个字符，未更改原值。');return}
    change(grid.map((row,i)=>i!==r?row:row.map((x,j)=>j===c?v:x)))
  }
  function paste(e:ClipboardEvent<HTMLInputElement>,r:number,c:number){
    const v=e.clipboardData.getData('text/plain')
    if(!/[\t\r\n]/.test(v)){
      if(!v)return
      const el=e.currentTarget,start=el.selectionStart??0,end=el.selectionEnd??start
      if(el.value.length-(end-start)+v.length<=MAX_CELL)return
      e.preventDefault();reject(cellLabel(slot,r,c)+' 超过 64 个字符，未更改原值。');return
    }
    e.preventDefault()
    try {change(pasteGrid(grid,slot,r,c,v))}catch(error){reject((error as Error).message)}
  }
  function nav(e:KeyboardEvent<HTMLInputElement>,r:number,c:number){
    if(e.nativeEvent.isComposing||e.altKey||e.ctrlKey||e.metaKey)return
    let i=r,j=c
    if(e.key==='ArrowUp')i--
    else if(e.key==='ArrowDown'||e.key==='Enter')i+=e.shiftKey?-1:1
    else if(e.key==='ArrowLeft'&&!e.shiftKey)j--
    else if(e.key==='ArrowRight'&&!e.shiftKey)j++
    else return
    if(i<0||i>=m||j<0||j>=n)return
    e.preventDefault();const field=document.getElementById(inputId(slot,i,j)) as HTMLInputElement|null
    field?.focus();field?.select()
  }
  return <section className="lab-fields-panel mat-editor" aria-label={'编辑矩阵 '+slot}>
    <header><h3><span className="mat-badge">{slot}</span>矩阵 {slot}</h3><small>{m} × {n}</small></header>
    <div className="mat-sizing">{([['行数',m],['列数',n]] as const).map(([label,value],i)=><label key={label}>{label}<select aria-label={slot+' '+label} value={value} onChange={e=>dimensions(i===0?Number(e.target.value):m,i===1?Number(e.target.value):n)}>{sides.map(s=><option key={s}>{s}</option>)}</select></label>)}</div>
    <div className="mat-scroll" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))setActive(null)}}>
      <table aria-label={'矩阵 '+slot+' 输入网格'}><thead><tr><td aria-hidden="true">#</td>{grid[0].map((_,c)=><th scope="col" key={c} data-lit={active?.[1]===c}>{c+1}</th>)}</tr></thead>
        <tbody>{grid.map((row,r)=><tr key={r}><th scope="row" data-lit={active?.[0]===r}>{r+1}</th>{row.map((v,c)=><td key={c} data-lit={active?.[0]===r||active?.[1]===c}>
          <input id={inputId(slot,r,c)} aria-label={cellLabel(slot,r,c)} type="text" inputMode="text" autoComplete="off" spellCheck={false} value={v} placeholder="·" onChange={e=>setCell(r,c,e.target.value)} onFocus={()=>setActive([r,c])} onKeyDown={e=>nav(e,r,c)} onPaste={e=>paste(e,r,c)}/>
        </td>)}</tr>)}</tbody></table></div>
    <div className="lab-controls"><button type="button" disabled={m!==n} title={m!==n?'单位阵需要方阵':undefined} onClick={()=>{if(!grid.some(row=>row.some(Boolean))||window.confirm('将矩阵 '+slot+' 替换为单位阵？'))change(identity(n))}}>填入单位阵 {slot}</button>
    <button type="button" disabled={!grid.some(row=>row.some(Boolean))} onClick={()=>{if(window.confirm('清空矩阵 '+slot+' 的所有单元格？保留行列数。'))change(resize([],m,n))}}>清空 {slot}</button></div>
  </section>
}
