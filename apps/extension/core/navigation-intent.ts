type Candidate={label:string;kind?:string};
const numbers=['first','second','third','fourth','fifth','sixth','seventh','eighth','ninth','tenth','eleventh','twelfth'];
const normalize=(value:string)=>value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const quoted=(goal:string,fragment:string)=>(' '+normalize(goal)+' ').includes(' '+normalize(fragment)+' ');
const title=(item:Candidate)=>normalize(item.kind?item.label.replace(/^Visible (?:search result|video) \d+:\s*/,''):item.label);

/** The model routes the request; this only verifies a cited target before skipping review. */
export function clearNavigationReference(goal:string,reference:string|undefined,index:number,items:readonly Candidate[]){
 if(!reference||!items[index]||!quoted(goal,reference)||/\b(?:not|never|don't|don’t|instead|unless|then|or|except)\b/i.test(goal))return false;
 if(/^(?:what|which|why|how|is|does|do i|can i)\b/i.test(goal.trim()))return false;
 if(!/\b(?:open|visit|view|go to|take me to|show me|follow)\b/i.test(goal))return false;
 const name=normalize(reference);
 const named=items.map(title).map((label,i)=>label===name?i:-1).filter(i=>i>=0);
 if(named.length)return named.length===1&&named[0]===index;
 const cue=name.replace(/^the /,'').replace(/ (?:item|result|link|one)$/,'').replace(/^(?:item|result|link|number) /,'');
 if(numbers[index]===cue||['1st','2nd','3rd'][index]===cue||(index>=3&&String(index+1)+'th'===cue))return true;
 return cue===String(index+1)&&new RegExp('(?:\\b(?:item|result|link|number)\\s+|#\\s*)'+(index+1)+'\\b','i').test(goal);
}

export function explicitNextGoal(goal:string,after:string){
 const raw=goal.toLowerCase().replace(/\s+/g,' ').trim(),part=after.toLowerCase().replace(/\s+/g,' ').trim();
 return part.length>3&&raw!==part&&raw.includes(part)&&/\b(?:then|after that|and)\b/i.test(raw);
}

export function requestedTab(goal:string,proposal?:'current'|'new'){
 const current=/\b(?:same|current|this|existing) tab\b/i.test(goal);
 const fresh=/\b(?:new|another|separate) tab\b/i.test(goal);
 if(current&&fresh)throw new Error('Specify whether to use this tab or open a new one.');
 if(current||fresh)return current?'current':'new';
 return proposal??'current';
}

/** Check the requested resource, not merely the domain. Accept a trailing-slash
 * canonicalization and the known YouTube home host alias only. */
export function verifiedNavigationDestination(requested:string,landed:string){
 try{
  const a=new URL(requested),b=new URL(landed);
  if(a.protocol!=='https:'||b.protocol!=='https:'||a.username||a.password||b.username||b.password)return false;
  if(a.search!==b.search||a.hash!==b.hash)return false;
  if(a.origin==='https://youtube.com'&&b.origin==='https://www.youtube.com'&&a.pathname==='/'&&b.pathname==='/')return true;
  const samePath=a.pathname===b.pathname||
   (!a.pathname.endsWith('/')&&a.pathname+'/'===b.pathname)||(!b.pathname.endsWith('/')&&b.pathname+'/'===a.pathname);
  return a.origin===b.origin&&samePath;
 }catch{return false}
}
