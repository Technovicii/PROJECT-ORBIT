import { Braces, Calculator, QrCode, Image, FileText, type LucideIcon } from 'lucide-react'
import type { ComponentType } from 'react'
import type { ToolProps } from './runtime'
import { localModule } from './lazyModule'
import { orderedCatalog, type ToolInfo } from './catalog'

export interface ToolModule { default: ComponentType<ToolProps>; prepareOffline?: () => Promise<unknown> }
export interface RegisteredTool extends ToolInfo {
  icon: LucideIcon; hint: string; load: () => Promise<ToolModule>
}
// Vite emits separate chunks; the dashboard and the catalog contain no codec or diff implementation.
const builtins = import.meta.glob<ToolModule>('./tools/*/index.tsx')
const load = (id: string) => localModule(() => {
  const importer = builtins[`./tools/${id}/index.tsx`]
  return importer ? importer() : Promise.reject(new Error('未知或未安装的内置工具'))
})
export const catalog = orderedCatalog<RegisteredTool>([
  {id:'qr', name:'二维码工具', category:'编码与识别', order:10, icon:QrCode, load:load('qr'),
    keywords:['扫码','QR','图片','链接','摄像头','PNG','SVG','Wi-Fi','联系人','邮件','Logo'], description:'生成文本、网址等模板二维码，调整样式，也能从图片读回原文。',
    tabs:[{id:'generate', name:'生成'},{id:'scan', name:'识别'}],
    hint:'生成后可用识别页复核原文。摄像头只在主动开启后工作，识别出的链接不会自动打开。'},
  {id:'math', name:'数学工具', category:'计算与工程', order:20, icon:Calculator, load:load('math'),
    keywords:['角度','计算器','圆轴','单位','换算','三角函数','压力','扭矩','面积','公式收藏','计算历史'], description:'用科学计算器验证公式，或在常用工程单位间换算。',
    tabs:[{id:'calculator', name:'科学计算器'},{id:'units', name:'单位换算'}],
    hint:'三角函数计算前请确认 DEG / RAD。历史默认仅本次会话；主动收藏的公式或显式启用的历史独立保存在本机，可在数学工具清除。'},
  {id:'text', name:'文本工具', category:'文字与数据', order:30, icon:Braces, load:load('text'),
    keywords:['字数','统计','整理','JSON','格式化','diff','文本对比','差异','字节','正则','批量替换'], description:'整理文字、校验 JSON、比较文本差异或按规则批量查找替换。',
    tabs:[{id:'clean', name:'统计与整理'},{id:'json', name:'JSON'},{id:'diff', name:'文本对比'},{id:'replace', name:'查找替换'}],
    hint:'原文只在本次实验室里处理。替换前可预览变化，复制失败时可手动选择文字。'},
  {id:'image', name:'图片工具', category:'媒体与文件', order:40, icon:Image, load:load('image'),
    keywords:['图片','压缩','裁剪','批量转换','PNG','JPEG','JPG','WebP'], description:'在本机裁剪、压缩、转换及批量导出静态图片。',
    tabs:[{id:'workbench',name:'图片工作台'}], hint:'图片原件只读，保存新副本。退出工作台会释放本次图片和结果。'},
  {id:'pdf', name:'PDF 工具', category:'媒体与文件', order:50, icon:FileText, load:load('pdf'),
    keywords:['PDF','合并','拆分','旋转','页面提取','文档'], description:'在本机选择、整理并另存 PDF 页面。',
    tabs:[{id:'workbench',name:'PDF 工作台'}], hint:'PDF 原件只读；不保证数字签名、交互表单或嵌入对象保真。退出工作台会释放本次资料。'},
])
export const toolIds = catalog.map(tool => tool.id)
