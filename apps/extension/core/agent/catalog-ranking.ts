export type CatalogMetric='lowest_price'|'highest_price'|'highest_stars';

export function catalogRankingIntent(goal:string):CatalogMetric|undefined{
 const match=/^(?:please\s+)?(?:show me|identify|which (?:product|repository) (?:has|is))\s+(?:the\s+)?(cheapest product|most expensive product|product with the (?:lowest|highest) price|lowest (?:product )?price|highest (?:product )?price|repository with the most stars|most (?:repository )?stars)\s+(?:on|among (?:the )?(?:visible|rendered) (?:items|results) on)\s+(?:this|the current) page[.!?]*$/i.exec(goal.trim());
 if(!match)return;
 const criterion=match[1].toLowerCase();
 return criterion.includes('stars')?'highest_stars':/most expensive|highest/.test(criterion)?'highest_price':'lowest_price';
}

/** A read-only census of one physical collection. Values must be exact,
 * rendered, comparable and attributable to every inspected card. */
export function captureCatalogRanking(expectedUrl:string,metric:CatalogMetric,allowBackground=false){
 if(location.href!==expectedUrl||location.protocol!=='https:'||(!allowBackground&&document.visibilityState!=='visible')||
    document.querySelector('dialog[open],[aria-modal="true"]'))return;
 const excluded='[hidden],[inert],[aria-hidden="true"],[data-private],[data-sensitive],[data-ad],nav,aside,form,[contenteditable],details:not([open])';
 const visible=(node:HTMLElement)=>{
  if(node.closest(excluded)||!node.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}))return false;
  const box=node.getBoundingClientRect();
  let left=Math.max(0,box.left),right=Math.min(innerWidth,box.right);
  let top=Math.max(0,box.top),bottom=Math.min(innerHeight,box.bottom);
  for(let parent=node.parentElement;parent&&parent!==document.body;parent=parent.parentElement){
   const style=getComputedStyle(parent),clip=parent.getBoundingClientRect();
   if(style.overflowX!=='visible'){left=Math.max(left,clip.left);right=Math.min(right,clip.right)}
   if(style.overflowY!=='visible'){top=Math.max(top,clip.top);bottom=Math.min(bottom,clip.bottom)}
  }
  return right>left&&bottom>top;
 };
 const stars=metric==='highest_stars';
 const marker=stars?'[data-testid="stargazer-count"],[itemprop="interactionCount"],a[href$="/stargazers"]':'[itemprop="price"],[data-testid="product-price"]';
 const cardSelector='article,li,[role="article"],[role="listitem"],[itemscope][itemtype$="/Product"]';
 const markers=document.querySelectorAll<HTMLElement>(marker);
 if(markers.length>500)return;
 const cards=new Set<HTMLElement>();
 for(const node of markers){
  const card=node.closest<HTMLElement>(cardSelector);
  if(card&&card.closest('main,[role="main"]')&&visible(card))cards.add(card);
 }
 if(cards.size<2||cards.size>50)return;
 const first=[...cards][0];
 const root=first.parentElement;
 if(!root||[...cards].some(card=>card.parentElement!==root))return;
 const identities=globalThis as typeof globalThis&{__browserAssistantRankingIdentity?:WeakMap<Element,string>};
 const keys=identities.__browserAssistantRankingIdentity??=new WeakMap<Element,string>();
 const identity=(node:Element)=>{
  let key=keys.get(node);
  if(!key){key=crypto.randomUUID();keys.set(node,key)}
  return key;
 };
 const entries=[];
 const urls=new Set<string>();
 for(const card of Array.from(root.children).filter((node):node is HTMLElement=>node instanceof HTMLElement&&node.matches(cardSelector)&&visible(node))){
  const labels=Array.from(card.querySelectorAll<HTMLAnchorElement>('a[href]')).filter(a=>visible(a)&&
   a.closest(cardSelector)===card&&!a.matches(marker)&&!!a.innerText.trim());
  const unique=new Map(labels.map(a=>[a.href,a]));
  if(unique.size!==1)return;
  const label=[...unique.values()][0],title=label.innerText.replace(/\s+/g,' ').trim();
  const url=new URL(label.href);
  if(url.origin!==location.origin||url.username||url.password||url.search||url.hash||urls.has(url.href)||!title||title.length>140)return;
  urls.add(url.href);
  const values=Array.from(card.querySelectorAll<HTMLElement>(marker)).filter(node=>visible(node)&&node.closest(cardSelector)===card);
  if(values.length!==1)return;
  const node=values[0];
  if(stars&&node instanceof HTMLAnchorElement&&node.href!==url.href.replace(/\/$/,'')+'/stargazers')return;
  const raw=node.innerText.replace(/\s+/g,' ').trim();
  const match=stars?/^([0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?: stars?)?$/i.exec(raw):
   /^(USD|EUR|GBP|INR|\$|€|£|₹)\s*([0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\.([0-9]{2}))?$/.exec(raw);
  if(!match)return;
  const unit=stars?'stars':({'€':'EUR','£':'GBP','₹':'INR'} as Record<string,string>)[match[1]]??match[1];
  const whole=Number(match[stars?1:2].replace(/,/g,''));
  const value=stars?whole:whole*100+Number(match[3]??0);
  if(!Number.isSafeInteger(value))return;
  entries.push({card:identity(card),node:identity(node),link:identity(label),title,url:url.href,unit,value});
 }
 if(entries.length!==cards.size||new Set(entries.map(row=>row.unit)).size!==1)return;
 return {root:identity(root),entries};
}

export function rankObservedCatalog(first:ReturnType<typeof captureCatalogRanking>,second:ReturnType<typeof captureCatalogRanking>,metric:CatalogMetric){
 if(!first||!second||JSON.stringify(first)!==JSON.stringify(second))return;
 const sorted=[...second.entries].sort((a,b)=>metric==='lowest_price'?a.value-b.value:b.value-a.value);
 if(sorted.length<2||sorted[0].value===sorted[1].value)return;
 return {winner:sorted[0],count:sorted.length};
}
