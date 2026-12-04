// Narrow, whole-request authority for browser-level operations. A compound
// request still goes through the planner; it never matches a substring here.
type TabAction='new'|'next'|'previous'|'zoom_in'|'zoom_out'|'zoom_reset'|'mute'|'unmute'|'back';
export type TabObjective={operation:TabAction;count:number};
const counts:Readonly<Record<string,number>>={a:1,one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,eleven:11,twelve:12};
export function tabObjective(goal:string):TabObjective|undefined{
 const command=goal.trim().toLowerCase().replace(/[.!?]+$/,'').replace(/\s+/g,' ')
  .replace(/^(?:please |could you |can you |would you )+/,'').replace(/ please$/,'');
 const create=/^(?:open|create) (?:(a|another|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d{1,3}) )?(?:new |blank |empty ){0,2}(tab|tabs)$/.exec(command);
 if(create&&(/\b(?:new|empty|blank|another)\b/.test(command)||create[2]==='tabs')){
  const raw=create[1]??'one',count=raw==='another'?1:counts[raw]??Number(raw);
  return {operation:'new',count};
 }
 const switchTab=/^(?:switch to |go to )?(?:the )?(next|previous) tab$/.exec(command);
 if(switchTab)return {operation:switchTab[1]==='next'?'next':'previous',count:1};
 const zoom=/^zoom (in|out)(?: (once|twice))?(?: on (?:this|the) (?:tab|page))?$/.exec(command);
 if(zoom)return {operation:zoom[1]==='in'?'zoom_in':'zoom_out',count:zoom[2]==='twice'?2:1};
 if(/^(?:go|get|take me) back(?: to the previous page)?$/.test(command))return {operation:'back',count:1};
 if(/^(?:reset (?:the )?(?:(?:tab|page) )?zoom|zoom back to normal)$/.test(command))return {operation:'zoom_reset',count:1};
 const audio=/^(mute|unmute|silence) (?:(?:this|the current|current|the) )?tab$/.exec(command);
 if(audio)return {operation:audio[1]==='unmute'?'unmute':'mute',count:1};
}

// The planner may pick the next operation, but it cannot grant browser-level
// authority or increase its quantity. Ground a whole bounded sequence before
// the first dispatch; unrecognized or ambiguous scope is not executable.
export function authorizedTabPlan(goal:string):TabObjective[]{
 const normalized=goal.trim().toLowerCase().replace(/[.!?]+$/,'').replace(/\s+/g,' ')
  .replace(/^(?:please |could you |can you |would you )+/,'').replace(/ please$/,'');
 const parts=normalized.split(/[,;]\s*(?:(?:and\s+)?then\s+|and\s+)?|\s+(?:and\s+then|then|and)\s+/);
 const plan=parts.map(part=>{
  const exact=tabObjective(part);
  if(exact)return exact;
  const create=/^(?:give me|start|bring up|put me in|pop open|make) (a|an|another|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d{1,3}) (?:fresh|empty|blank|new) (?:browser )?tabs?$/.exec(part);
  if(create)return {operation:'new' as const,count:/^(?:an|another)$/.test(create[1])?1:counts[create[1]]??Number(create[1])};
  if(/^(?:go a little larger|make (?:this|the) page (?:a little )?larger)$/.test(part))return {operation:'zoom_in' as const,count:1};
  if(/^(?:quiet this tab|turn off (?:the )?sound (?:in|on) this tab)$/.test(part))return {operation:'mute' as const,count:1};
  if(/^(?:zoom back to 100(?:%| percent)|return (?:the )?page to normal zoom)$/.test(part))return {operation:'zoom_reset' as const,count:1};
  if(/^(?:go|get|take me) back$/.test(part))return {operation:'back' as const,count:1};
 });
 if(!plan.length||plan.some(item=>!item))return [];
 return plan as TabObjective[];
}
