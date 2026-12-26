import { createContext } from 'react'
import type { PalettePrefs } from './palettePrefs'
export const PaletteContext=createContext<{prefs:PalettePrefs;pick:(target:HTMLElement)=>Promise<string|null>;remember:(color:string)=>void;favorite:(color:string)=>void}|null>(null)
