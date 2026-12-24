import {Fragment} from 'react';
export function decodeResponseEntities(text:string){
 return text.replace(/&(?:amp|lt|gt|quot|apos|nbsp|#\d{1,7}|#x[0-9a-f]{1,6});/gi,entity=>{
  const names:Record<string,string>={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' '};
  const term=entity.slice(1,-1).toLowerCase();
  if(term in names)return names[term];
  const n=term.startsWith('#x')?parseInt(term.slice(2),16):parseInt(term.slice(1),10);
  return n>0&&n<=0x10ffff&&!(n>=0xd800&&n<=0xdfff)?String.fromCodePoint(n):'';
 });
}
export function speechResponse(text:string){
 return decodeResponseEntities(text).replace(/\\([*_`#])/g,'$1')
  .replace(/!\[([^\]]*)\]\([^)]*\)/g,'$1').replace(/\[([^\]]+)\]\([^)]*\)/g,'$1')
  .replace(/https?:\/\/[^\s)]+/gi,'website link')
  .replace(/^\s*(?:#{1,6}\s+|[-*+]\s+|>\s*)/gm,'')
  .replace(/\*+|_+|`+|~{2,}/g,'').replace(/\s+/g,' ').trim();
}
function inline(text:string){
 // Render text with React escaping. No HTML injection or executable links.
 const parts=text.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`|\[[^\]\n]+\]\([^\s)]+\))/g);
 return parts.map((part,i)=>{
  if(part.startsWith('**')&&part.endsWith('**'))return <strong key={i}>{part.slice(2,-2)}</strong>;
  if(part.startsWith('`')&&part.endsWith('`'))return <code key={i}>{part.slice(1,-1)}</code>;
  const link=part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
  if(link)try{const u=new URL(link[2]);if(u.protocol==='https:'&&!u.username&&!u.password)return <a key={i} href={u.href} target="_blank" rel="noopener noreferrer">{link[1]}</a>}catch{}
  return <Fragment key={i}>{part}</Fragment>;
 });
}
export function ConversationResponse({text}:{text:string}){
 const lines=decodeResponseEntities(text).split('\n');
 return <div className="conversation-formatted">{lines.map((line,i)=>{
  const heading=line.match(/^#{1,6}\s+(.+)$/);
  if(heading)return <strong key={i} className="conversation-heading">{inline(heading[1])}</strong>;
  const bullet=line.match(/^\s*[-*+]\s+(.+)$/);
  return <p key={i}>{bullet?<>{'• '}{inline(bullet[1])}</>:inline(line||' ')}</p>;
 })}</div>
}
