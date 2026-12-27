import { webLink } from './model.ts'

export const templates = {text:'纯文本', url:'网址', wifi:'Wi-Fi', contact:'联系人', email:'邮件'} as const
export type Template = keyof typeof templates
export type Fields = {
  text: string; url: string; ssid: string; security:'WPA'|'WEP'|'nopass'; password:string; hidden:boolean;
  name:string; phone:string; contactEmail:string; org:string; address:string; subject:string; body:string;
}
export const defaults: Fields = {text:'',url:'',ssid:'',security:'WPA',password:'',hidden:false,name:'',phone:'',contactEmail:'',org:'',address:'',subject:'',body:''}
const mailPattern = /^[^\s@?&#,;:<>]+@[^\s@?&#,;:<>]+\.[^\s@?&#,;:<>]+$/u
const reject = (msg:string): never => {throw new Error(msg)}
// Wi-Fi is a semicolon-delimited sequence. Newlines are literal data, not delimiters.
const wifiEscape = (s:string)=>s.replace(/[\\;,:"]/g, c=>'\\'+c)
const cardEscape = (s:string)=>s.replace(/\\/g,'\\\\').replace(/\r\n|\r|\n/g,'\\n').replace(/[;,]/g,c=>'\\'+c)
const cardUnescape = (s:string)=>s.replace(/\\([\\,;nN])/g,(_,ch:string)=>ch.toLowerCase()==='n'?'\n':ch)

export function payload(template:Template, f:Fields): string {
  switch (template) {
    case 'text': return f.text
    case 'url': return webLink(f.url) ? f.url : reject('请输入完整的 HTTP 或 HTTPS 网址，不要包含空格或登录凭据。')
    case 'wifi': {
      if (!f.ssid.trim()) reject('请填写 Wi-Fi 网络名称。')
      if (f.security !== 'nopass' && !f.password) reject('所选安全类型需要密码。')
      return 'WIFI:T:'+f.security+';S:'+wifiEscape(f.ssid)+';'+(f.security==='nopass'?'':'P:'+wifiEscape(f.password)+';')+'H:'+f.hidden+';;'
    }
    case 'contact': {
      if (!f.name.trim()) reject('请填写联系人姓名。')
      if (f.contactEmail && !mailPattern.test(f.contactEmail)) reject('请检查联系人邮箱格式。')
      return ['BEGIN:VCARD','VERSION:3.0','N:'+cardEscape(f.name)+';;;;','FN:'+cardEscape(f.name),...(f.phone?['TEL:'+cardEscape(f.phone)]:[]),...(f.contactEmail?['EMAIL:'+cardEscape(f.contactEmail)]:[]),...(f.org?['ORG:'+cardEscape(f.org)]:[]),'END:VCARD'].join('\r\n')
    }
    case 'email': {
      if (!mailPattern.test(f.address)) reject('请填写有效的收件人邮箱地址。')
      const query = [f.subject?'subject='+encodeURIComponent(f.subject):'', f.body?'body='+encodeURIComponent(f.body):''].filter(Boolean).join('&')
      return 'mailto:'+encodeURIComponent(f.address).replace('%40','@')+(query?'?'+query:'')
    }
  }
}

export type Details = {kind:string; rows:[string,string][]; password?:string}
function wifiPairs(s:string) {
  const pairs = new Map<string,string>(); let part=''
  const take=()=>{const colon=part.indexOf(':'); if(colon>0)pairs.set(part.slice(0,colon),part.slice(colon+1)); part=''}
  for(let i=0;i<s.length;i++){ const c=s[i]; if(c==='\\' && i+1<s.length)part+=s[++i]; else if(c===';')take(); else part+=c }
  take();return pairs
}
/** No navigation: these are display-only values, never links or commands. */
export function structured(raw:string): Details|null {
  if(/^WIFI:/i.test(raw)){
    const m=wifiPairs(raw.slice(5));return {kind:'Wi-Fi',rows:[['网络名称',m.get('S')??''],['安全类型',m.get('T')??''],['隐藏网络',m.get('H')==='true'?'是':'否']],password:m.get('P')}
  }
  if(/^BEGIN:VCARD\r?\n/i.test(raw)){
    const m=new Map<string,string>()
    for(const line of raw.replace(/\r?\n[ \t]/g,'').split(/\r?\n/)){
      const colon=line.indexOf(':'); if(colon<0)continue
      m.set(line.slice(0,colon).split(';')[0].toUpperCase(),cardUnescape(line.slice(colon+1)))
    }
    return {kind:'联系人',rows:[['姓名',m.get('FN')??''],['电话',m.get('TEL')??''],['邮箱',m.get('EMAIL')??''],['单位',m.get('ORG')??'']]}
  }
  if(/^mailto:/i.test(raw)){
    try{
      const u=new URL(raw);return {kind:'邮件',rows:[['收件人',decodeURIComponent(u.pathname)],['主题',u.searchParams.get('subject')??''],['正文',u.searchParams.get('body')??'']]}
    }catch{return null}
  }
  return null
}
