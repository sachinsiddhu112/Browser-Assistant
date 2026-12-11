import type {BrowserAdapter} from './browser-adapter';

export function requestsCurrentTabDetails(goal:string){
 const text=goal.trim().replace(/[?.!]+$/,'');
 return /^(?:(?:can (?:you|u)|could you|please)\s+)*(?:(?:what(?: is|'s)|which(?: is|'s)|identify|show me|tell me)\s+(?:(?:the|my|this)\s+)?(?:current|active)\s+(?:page|tab)(?: or (?:page|tab))?|(?:what|which)\s+(?:page|tab|site|website)\s+am i on|what(?: is|'s) open right now|where am i)$/i.test(text);
}

/** Chrome metadata only. The rendered answer stays in the extension. */
export async function getCurrentTabDetails(windowId:number,transport:Pick<BrowserAdapter,'listTabs'>){
 const query={active:true,windowId};
 const [first]=await transport.listTabs(query);
 const [tab]=await transport.listTabs(query);
 if(first?.id===undefined||tab?.id!==first.id||tab.windowId!==windowId||
    tab.pendingUrl||first.url!==tab.url)return 'I couldn’t confirm the active tab. Try again once the page settles.';
 const title=tab.title?.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu,' ').trim().slice(0,180);
 let site:string|undefined;
 try{
  const url=new URL(tab.url??'');
  if(url.protocol==='https:'||url.protocol==='http:')site=url.hostname.replace(/^www\./,'');
 }catch{/* Chrome may withhold the URL for tabs without access. */}
 if(site==='youtube.com')site='YouTube';
 return site&&title?`You’re on ${site}. Tab title: ${title}.`:
  site?`You’re on ${site}.`:title?`Your active tab is titled ${title}.`:
  'Chrome hasn’t shared a title or website for this tab.';
}
