import {useState} from 'react'
const guides={
  Edge:{start:'打开「收藏夹」；也可在地址栏输入 edge://favorites。',menu:'在收藏夹面板或管理页的「…」中选择「导出收藏夹」，保存 HTML。',source:'https://www.microsoft.com/en-us/edge/learning-center/how-to-organize-sync-bookmarks-across-browsers'},
  Chrome:{start:'打开右上角「⋮」→「书签和清单」→「书签管理器」（chrome://bookmarks）。',menu:'使用书签管理器内的「⋮」而非浏览器主菜单，选择「导出书签」，保存 HTML。',source:'https://support.google.com/chrome/answer/96816?hl=zh-Hans'},
  Firefox:{start:'打开「☰」→「书签」→「管理书签」，进入资料库窗口。',menu:'选择「导入和备份」→「导出书签到 HTML」，不要选择 Firefox 专用的备份格式。',source:'https://support.mozilla.org/zh-CN/kb/export-firefox-bookmarks-to-backup-or-transfer'},
}
export function BrowserGuide({choose,disabled}:{choose:()=>void;disabled:boolean}){
  const [browser,setBrowser]=useState<keyof typeof guides>('Edge'),g=guides[browser]
  return <section aria-label="浏览器迁移指引" className="bm-guide">
    <div className="bm-guide-tabs" role="group" aria-label="来源浏览器">{(Object.keys(guides) as (keyof typeof guides)[]).map(k=><button key={k} type="button" aria-pressed={k===browser} onClick={()=>setBrowser(k)}>{k}</button>)}</div>
    <ol><li>{g.start}</li><li>{g.menu}</li><li>回到这里选择已导出的文件，核对预览后再导入。</li></ol>
    <small>以上为桌面版菜单，版本、语言和操作系统可能影响名称或位置。<a href={g.source} target="_blank" rel="noopener noreferrer">查看 {browser} 官方说明</a></small>
    <button disabled={disabled} type="button" onClick={choose}>已有文件，直接导入</button>
  </section>
}
