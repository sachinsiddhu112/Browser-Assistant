export const MAIL_ORIGIN='https://mail.google.com';
export function privateMailbox(raw:string){
 try{return new URL(raw).origin===MAIL_ORIGIN}catch{return false}
}

const amounts:Record<string,number>={one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10};
export function mailPreviewCount(raw:string):number|null{
 const m=/^(?:(?:please|could you|can you)\s+)*(?:read(?:\s+out)?|show(?:\s+me)?|list|summari[sz]e)\s+(?:me\s+)?(?:(?:the|my)\s+)?(?:(?:first|latest|newest|top)\s+)?(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:visible\s+)?(?:e-?mails?|mails?|messages?)(?:\s+(?:here|on this page|in (?:my|the) inbox))?[.!?]*$/i.exec(raw.trim());
 if(!m)return null;
 const n=amounts[m[1].toLowerCase()]??Number(m[1]);
 return Number.isInteger(n)&&n>0&&n<=10?n:null;
}

/** Runs only in the bound, verified mail document. Never opens a row. */
export function captureMailPreviews(count:number,expectedUrl:string){
 if(location.origin!=='https://mail.google.com'||location.href!==expectedUrl||!Number.isInteger(count)||count<1||count>10)return null;
 const main=document.querySelector('main,[role="main"]');
 if(!main)return [];
 const found:{sender:string;subject:string;snippet:string}[]=[];
 const text=(node:Element|null,max:number)=>node?.textContent?.replace(/\s+/g,' ').trim().slice(0,max)??'';
 for(const row of main.querySelectorAll('tr.zA, [role="row"]')){
  const box=row.getBoundingClientRect();
  if(!box.width||!box.height||box.bottom<=0||box.top>=window.innerHeight||
    getComputedStyle(row).visibility!=='visible'||row.closest('[hidden],[aria-hidden="true"]'))continue;
  const subject=text(row.querySelector('.bog,[data-legacy-thread-id],.y6 span'),140);
  const sender=text(row.querySelector('.yP,.zF,[email]'),80);
  if(!subject&&!sender)continue;
  found.push({sender,subject,snippet:text(row.querySelector('.y2'),160).replace(/^[-–]\s*/, '')});
  if(found.length>=count)break;
 }
 return found;
}
