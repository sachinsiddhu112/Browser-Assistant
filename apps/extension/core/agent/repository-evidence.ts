export type RepositoryResult={name:string;path:string;url:string;description:string;stars:number};
export type RepositoryEvidence=
 | {status:'verified';observedCount:number;top:[RepositoryResult,RepositoryResult]|[RepositoryResult,RepositoryResult,RepositoryResult];winner:RepositoryResult}
 | {status:'unavailable'|'insufficient'|'inexact_count'|'ambiguous'|'missing_description'};

/** Closed-world read of rendered GitHub repository search results, not a GitHub API.
 * The caller must independently bind the current permitted document and approved search.
 * Keep this function self-contained for browser.scripting.executeScript. */
export function captureRepositoryEvidence(expectedUrl:string,expectedQuery:string,pairOnly=false):RepositoryEvidence{
 const unavailable={status:'unavailable'} as const;
 let page:URL;
 try{page=new URL(expectedUrl)}catch{return unavailable}
 if(location.href!==expectedUrl||page.origin!=='https://github.com'||page.pathname!=='/search'||page.hash||
    page.username||page.password||page.searchParams.getAll('type').length!==1||page.searchParams.get('type')!=='repositories'||
    page.searchParams.getAll('q').length!==1||page.searchParams.get('q')!==expectedQuery||
    typeof expectedQuery!=='string'||expectedQuery.length>180)return unavailable;
 // Signed-in search can contain private repositories unless its scope is explicit.
 // Do not rely on HTTPS, user permissions, or a result merely looking public.
 const queryWords=expectedQuery.trim().split(/\s+/u);
 if(queryWords.filter(word=>word.toLowerCase()==='is:public').length!==1||
    queryWords.some(word=>word.toLowerCase()!=='is:public'&&(!/^[\p{L}\p{M}\p{N}_.+#-]+$/u.test(word)||/^(?:or|and|not)$/i.test(word)))||
    queryWords.length<2)return unavailable;

 const excluded='[hidden],[inert],[aria-hidden="true"],[data-private],[data-sensitive],form,nav,aside,[role="navigation"],[role="dialog"],[contenteditable],details:not([open])';
 const rendered=(node:HTMLElement)=>{
  if(node.closest(excluded))return false;
  if(node.checkVisibility&&!node.checkVisibility({checkVisibilityCSS:true,checkOpacity:true}))return false;
  const style=getComputedStyle(node),rect=node.getBoundingClientRect();
  return style.display!=='none'&&style.visibility==='visible'&&style.opacity!=='0'&&rect.width>0&&rect.height>0;
 };
 const clean=(value:string)=>value.replace(/\s+/gu,' ').trim();
 const repoPath=/^\/[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\/[a-z0-9_.-]+$/i;
 const safeRepoUrl=(href:string)=>{
  try{
   const link=new URL(href,page);
   if(link.origin!==page.origin||link.username||link.password||link.search||link.hash)return;
   return link;
  }catch{return}
 };
 const exactStars=(raw:string|null,attribute=false):number|null=>{
  if(!raw)return null;
  const value=clean(raw);
  const m=/^([0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\s+stars?)?$/i.exec(value);
  if(!m)return null;
  // A data-label like "1.2k stars" is not exact; use only an unambiguous integer.
  if(attribute&&value.length>34)return null;
  const count=Number(m[1].replace(/,/g,''));
  return Number.isSafeInteger(count)&&count>=0?count:null;
 };
 const privateMarker=(node:HTMLElement)=>[node.innerText,node.getAttribute('aria-label'),node.getAttribute('data-visibility')].some(value=>/^(?:private|internal)(?: repository)?$/i.test(clean(value??'')));
 const roots=Array.from(document.querySelectorAll<HTMLElement>('main [data-testid="results-list"],[role="main"] [data-testid="results-list"],main ul.repo-list,[role="main"] ul.repo-list')).filter(rendered);
 if(roots.length!==1)return unavailable;
 const root=roots[0];
 const legacySelector='[data-testid="results-list-item"],li.repo-list-item,li.Box-row';
 const legacyRows=Array.from(root.querySelectorAll<HTMLElement>(legacySelector));
 // Current public GitHub search uses CSS-module cards without per-card test
 // IDs. Match the structural family, not a deployment-specific hash.
 const modernRows=Array.from(root.querySelectorAll<HTMLElement>(':scope > div[class^="Result__"],:scope > div[class*=" Result__"]'));
 if(legacyRows.length&&modernRows.length)return unavailable;
 const modern=modernRows.length>0;
 const rows=modern?modernRows:legacyRows;
 if(rows.length>100)return unavailable;
 const cards=rows.filter(card=>rendered(card)&&(modern||!card.parentElement?.closest(legacySelector)));
 // Never silently omit other visible siblings from the ranked population.
 if(modern&&Array.from(root.children).some(child=>rendered(child as HTMLElement)&&!modernRows.includes(child as HTMLElement)))return unavailable;
 if(pairOnly?cards.length!==2:cards.length<3)return {status:'insufficient'};
 const entries:RepositoryResult[]=[],seen=new Set<string>();
 for(const card of cards){
  const visibility=card.querySelectorAll<HTMLElement>('[data-testid="repository-visibility"],[data-visibility],.Label,[aria-label="Private"],[aria-label="Internal"]');
  if(Array.from(visibility).some(node=>rendered(node)&&privateMarker(node)))return unavailable;
  if(card.getAttribute('aria-expanded')==='false')return unavailable;

  const links=Array.from(card.querySelectorAll<HTMLAnchorElement>('a[href]'));
  if(links.length>80)return unavailable;
  const identities=links.filter(a=>rendered(a)&&(!modern||a.closest('h3')!==null)).flatMap(a=>{
   const link=safeRepoUrl(a.href);
   if(!link||!repoPath.test(link.pathname)||link.pathname.length>180)return [];
   const name=clean(a.innerText).replace(/\s*\/\s*/g,'/');
   if('/'+name.toLowerCase()!==link.pathname.toLowerCase())return [];
   return [{name,path:link.pathname,url:link.href}];
  });
  const identity=identities[0];
  if(!identity||identities.some(x=>x.path.toLowerCase()!==identity.path.toLowerCase())||seen.has(identity.path.toLowerCase()))return unavailable;
  seen.add(identity.path.toLowerCase());
  const starLinks=links.filter(a=>rendered(a)&&safeRepoUrl(a.href)?.pathname.toLowerCase()===identity.path.toLowerCase()+'/stargazers');
  if(starLinks.length!==1)return {status:'inexact_count'};
  const starLink=starLinks[0];
  const evidence=[exactStars(starLink.innerText),exactStars(starLink.getAttribute('title'),true),exactStars(starLink.getAttribute('aria-label'),true)];
  for(const node of Array.from(starLink.querySelectorAll<HTMLElement>('[title],[aria-label]')).slice(0,12)){
   if(rendered(node))evidence.push(exactStars(node.getAttribute('title'),true),exactStars(node.getAttribute('aria-label'),true));
  }
  const counts=[...new Set(evidence.filter((count):count is number=>count!==null))];
  if(counts.length!==1)return {status:'inexact_count'};

  const descriptionFields=Array.from(card.querySelectorAll<HTMLElement>(modern?
   'div[class^="Content__"] > span.search-match,div[class*=" Content__"] > span.search-match':
   '[data-testid="result-description"],[data-testid="repository-description"],[itemprop="description"],p')).filter(node=>rendered(node)&&!node.querySelector(excluded)&&(!modern||!node.closest('h3,a')));
  const descriptions=[...new Set(descriptionFields.map(node=>clean(node.innerText)).filter(Boolean))];
  entries.push({...identity,description:descriptions.length===1?descriptions[0].slice(0,360):'',stars:counts[0]});
 }
 entries.sort((a,b)=>b.stars-a.stars);
 if(pairOnly){
  if(entries[0].stars===entries[1].stars)return {status:'ambiguous'};
  return {status:'verified',observedCount:2,top:[entries[0],entries[1]],winner:entries[0]};
 }
 // Report no complete ranking when a tie affects any of the reported positions.
 if(entries.slice(0,3).some((row,index)=>row.stars===entries[index+1]?.stars))return {status:'ambiguous'};
 const top=[entries[0],entries[1],entries[2]] as [RepositoryResult,RepositoryResult,RepositoryResult];
 if(top.some(row=>!row.description))return {status:'missing_description'};
 return {status:'verified',observedCount:entries.length,top,winner:top[0]};
}
