// Private notification rows never enter a cloud observation or persisted journal.
export type NotificationRow={text:string;unread:'unread'|'read'|'unknown'};
export function notificationReadRequest(text:string){
 if(!/\bnotifications?\b/i.test(text)||!/\b(?:read|tell|summari[sz]e|show|list|check|what|which|how many)\b/i.test(text)||/\b(?:open|go to|navigate|delete|mark|clear|send|reply)\b/i.test(text))return undefined;
 const count=/\b(?:top|first|last|latest|read|show|list)\s+(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\b/i.exec(text)?.[1];
 const nums=['','one','two','three','four','five','six','seven','eight','nine','ten'];
 return {count:Math.min(20,Math.max(1,count?(Number(count)||nums.indexOf(count.toLowerCase())):5)),unread:/\bunread\b/i.test(text)};
}
export function captureNotificationRows(expected:string,limit:number):NotificationRow[]{
 if(location.href!==expected||!/(?:^|\/)notifications(?:\/|$)/i.test(location.pathname)||document.querySelector('input[type=password],input[autocomplete=one-time-code]'))return [];
 const visible=(el:Element)=>{const r=el.getBoundingClientRect(),s=getComputedStyle(el);return r.width>0&&r.height>0&&r.bottom>0&&r.top<innerHeight&&r.right>0&&r.left<innerWidth&&s.visibility==='visible'&&s.display!=='none'&&!el.closest('[aria-hidden=true],[inert],nav,[role=navigation]')};
 const main=document.querySelector('main,[role=main]');if(!main)return [];
 // Prefer explicit notification row semantics, then article/list item rows.
 const selectors=['[data-testid=notification]','[role=listitem]','article'];
 let rows:Element[]=[];
 for(const selector of selectors){rows=Array.from(main.querySelectorAll(selector)).filter(visible);if(rows.length)break}
 const seen=new Set<string>(),out:NotificationRow[]=[];
 for(const row of rows){
  if(!(row instanceof HTMLElement))continue;
  const text=row.innerText.replace(/\s+/g,' ').trim().slice(0,800);
  if(!text||seen.has(text))continue;seen.add(text);
  const markers=[row,...Array.from(row.querySelectorAll('[aria-label],[data-unread],[data-testid]')).slice(0,60)];
  const unread=markers.some(e=>e.getAttribute('data-unread')==='true'||/^(?:unread|unread notification|notification unread)$/i.test(e.getAttribute('aria-label')??'')||/^(?:unread-indicator|notification-unread)$/i.test(e.getAttribute('data-testid')??''));
  const read=markers.some(e=>e.getAttribute('data-unread')==='false'||/^(?:read notification|notification read)$/i.test(e.getAttribute('aria-label')??''));
  out.push({text,unread:unread&&!read?'unread':read&&!unread?'read':'unknown'});
  if(out.length>=limit)break;
 }
 return out;
}
export function formatNotifications(rows:NotificationRow[],request:{count:number;unread:boolean}){
 const chosen=(request.unread?rows.filter(r=>r.unread==='unread'):rows).slice(0,request.count);
 const unknown=rows.filter(r=>r.unread==='unknown').length;
 return 'On-device notification review (visible rows only):\n'+(chosen.length?chosen.map((r,i)=>(i+1)+'. '+r.text+(r.unread==='unknown'?'':' ('+r.unread+')')).join('\n'):'No '+(request.unread?'explicitly marked unread ':'')+'notification rows could be verified.')+(unknown?'\nUnread status could not be established for '+unknown+' visible row(s).':'')+(chosen.length<request.count?'\nFewer than '+request.count+' matching visible notifications were verified.':'');
}
