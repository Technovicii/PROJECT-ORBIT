export type PalettePrefs={recent:string[];favorites:string[]}
export const palettePrefsKey='orbit.canvas.palette.v1'
export const paletteMaxColors=12
export const validHex=(v:unknown):v is string=>typeof v==='string'&&/^#[\da-f]{6}$/i.test(v)
export function parseHex(v:string){const s=v.trim().replace(/^#/,'');return /^[\da-f]{6}$/i.test(s)?'#'+s.toLowerCase():null}
export function parseRgb(values:readonly string[]){
  if(values.length!==3||values.some(v=>!/^\d{1,3}$/.test(v.trim())||Number(v)>255))return null
  return '#'+values.map(v=>Number(v).toString(16).padStart(2,'0')).join('')
}
export function rgbOf(hex:string):[number,number,number]{const v=validHex(hex)?hex:'#334155';return [1,3,5].map(i=>parseInt(v.slice(i,i+2),16)) as [number,number,number]}
const unique=(values:unknown)=>Array.isArray(values)?[...new Set(values.filter(validHex).map(v=>v.toLowerCase()))].slice(0,paletteMaxColors):[]
export function readPalettePrefs(storage?:Pick<Storage,'getItem'>):PalettePrefs{
  try{const v=JSON.parse((storage??localStorage).getItem(palettePrefsKey)??'{}');return {recent:unique(v?.recent),favorites:unique(v?.favorites)}}catch{return {recent:[],favorites:[]}}
}
export function writePalettePrefs(prefs:PalettePrefs,storage?:Pick<Storage,'setItem'>){try{(storage??localStorage).setItem(palettePrefsKey,JSON.stringify(prefs))}catch{/* Preference failure must not block editing. */}}
export function rememberColor(prefs:PalettePrefs,color:string):PalettePrefs{return validHex(color)?{...prefs,recent:unique([color,...prefs.recent])}:prefs}
export function toggleFavorite(prefs:PalettePrefs,color:string):PalettePrefs{
  if(!validHex(color))return prefs
  const value=color.toLowerCase();return {...prefs,favorites:prefs.favorites.includes(value)?prefs.favorites.filter(c=>c!==value):unique([value,...prefs.favorites])}
}
