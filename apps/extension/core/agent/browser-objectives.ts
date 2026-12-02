// Narrow, whole-request authority for browser-level operations. A compound
// request still goes through the planner; it never matches a substring here.
type TabAction='new'|'next'|'previous'|'zoom_in'|'zoom_out'|'zoom_reset'|'mute'|'unmute';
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
 const zoom=/^zoom (in|out)(?: once)?(?: on (?:this|the) (?:tab|page))?$/.exec(command);
 if(zoom)return {operation:zoom[1]==='in'?'zoom_in':'zoom_out',count:1};
 if(/^(?:reset (?:the )?(?:(?:tab|page) )?zoom|zoom back to normal)$/.test(command))return {operation:'zoom_reset',count:1};
 const audio=/^(mute|unmute|silence) (?:(?:this|the current|current|the) )?tab$/.exec(command);
 if(audio)return {operation:audio[1]==='unmute'?'unmute':'mute',count:1};
}
