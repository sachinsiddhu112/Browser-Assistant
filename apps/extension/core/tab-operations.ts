// Match whole, explicit commands only. No webpage data or model-supplied target
// can choose a tab or change browser configuration.
export type TabOperation =
 | {type:'audio';muted:boolean}
 | {type:'zoom';direction:'in'|'out'|'reset'}
 | {type:'new-tab'};

export function tabOperation(input:string):TabOperation|null{
 const command=input.trim().toLowerCase().replace(/[.!?]+$/,'').replace(/\s+/g,' ')
  .replace(/^(?:please |could you |can you )/,'').replace(/ please$/,'');
 if(/^(?:open|create) (?:a |another )?(?:blank |empty )?new tab$/.test(command)||
    /^(?:open|create) (?:a |another )(?:blank|empty) tab$/.test(command))return {type:'new-tab'};
 if(/^(?:mute|silence) (?:(?:this|the current|current|the) )?tab$/.test(command))return {type:'audio',muted:true};
 if(/^unmute (?:(?:this|the current|current|the) )?tab$/.test(command))return {type:'audio',muted:false};
 const zoom=/^zoom (in|out)(?: (?:on )?(?:this |the )?(?:tab|page))?$/.exec(command);
 if(zoom)return {type:'zoom',direction:zoom[1] as 'in'|'out'};
 if(/^(?:reset zoom|reset (?:the )?(?:page |tab )?zoom|zoom back to (?:normal|100%|100 percent))$/.test(command))
  return {type:'zoom',direction:'reset'};
 return null;
}

const levels=[0.25,0.33,0.5,0.67,0.75,0.8,0.9,1,1.1,1.25,1.5,1.75,2,2.5,3,4,5];
export function nextZoom(current:number,direction:'in'|'out'|'reset'){
 if(direction==='reset')return 1;
 if(direction==='in')return levels.find(level=>level>current+0.001)??current;
 return levels.findLast(level=>level<current-0.001)??current;
}
