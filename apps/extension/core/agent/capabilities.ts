import type {AgentDecision} from '@browser-assistant/shared';
import type {ObjectiveRequirement} from './outcomes';

type RequirementSpec={
 label:string;requirement:ObjectiveRequirement;
 execution:'browser'|'model-assisted';data:'tab metadata'|'public structure'|'local mailbox';
 verification:readonly (AgentDecision['kind']|'list_items'|'mail_applications'|'page_summary')[];
 retry:'read-only'|'pre-dispatch'|'none';
};
export const capabilityRegistry={
 tab:{label:'Verify the requested tab operation',requirement:'tab_operation_verified',execution:'browser',data:'tab metadata',verification:['tab'],retry:'none'},
 navigate:{label:'Reach the requested website',requirement:'destination_matches',execution:'browser',data:'tab metadata',verification:['navigate'],retry:'pre-dispatch'},
 draft:{label:'Enter the approved draft',requirement:'text_matches',execution:'model-assisted',data:'public structure',verification:['draft'],retry:'pre-dispatch'},
 send_prompt:{label:'Submit the approved prompt',requirement:'submission_confirmed',execution:'model-assisted',data:'public structure',verification:['send_prompt'],retry:'read-only'},
 catalog_search:{label:'Open the requested search results',requirement:'search_results_opened',execution:'model-assisted',data:'public structure',verification:['search','youtube_search'],retry:'none'},
 list_items:{label:'Verify the requested number of visible items',requirement:'result_count_matches',execution:'browser',data:'public structure',verification:['list_items'],retry:'read-only'},
 open_link:{label:'Open the originally listed item',requirement:'item_identity_matches',execution:'model-assisted',data:'public structure',verification:['open_link'],retry:'pre-dispatch'},
 play_media:{label:'Verify playback of the originally listed video',requirement:'media_playback_confirmed',execution:'model-assisted',data:'public structure',verification:['play_media'],retry:'read-only'},
 unverified_follow_up:{label:'Verify the remaining requested work',requirement:'requested_criteria_satisfied',execution:'model-assisted',data:'public structure',verification:[],retry:'none'},
 compare_repositories:{label:'Compare three rendered public repositories by their star counts and descriptions',requirement:'repository_comparison_verified',execution:'browser',data:'public structure',verification:['page_summary'],retry:'read-only'},
 summarize_page:{label:'Summarize the verified page',requirement:'observed_page_summarized',execution:'model-assisted',data:'public structure',verification:['page_summary'],retry:'read-only'},
 mail_applications:{label:'Check dated application confirmations locally',requirement:'mail_application_evidence',execution:'browser',data:'local mailbox',verification:['mail_applications'],retry:'read-only'},
} as const satisfies Record<string,RequirementSpec>;
export type CapabilityRequirement=keyof typeof capabilityRegistry;
export function verifiesCapability(requirement:CapabilityRequirement,kind:RequirementSpec['verification'][number]){
 return (capabilityRegistry[requirement].verification as RequirementSpec['verification']).includes(kind);
}

export type ObjectiveSpec={id:string;requirement:CapabilityRequirement;dependsOn:readonly string[];target?:string};
/** Validate the execution graph independently of whoever proposed its order.
 * This check does not authorize side effects; browser policy still gates every action. */
export function validateObjectivePlan(input:readonly ObjectiveSpec[]):ObjectiveSpec[]{
 if(input.length>10)throw new Error('The objective plan exceeds the supported size.');
 const seen=new Set<string>();
 return input.map(objective=>{
  if(!/^o[1-9]\d?$/.test(objective.id)||seen.has(objective.id)||!Object.hasOwn(capabilityRegistry,objective.requirement)||
     new Set(objective.dependsOn).size!==objective.dependsOn.length||!objective.dependsOn.every(dep=>seen.has(dep))||
     (objective.target!==undefined&&(objective.requirement!=='navigate'||!/^site-[1-9]\d?$/.test(objective.target))))
   throw new Error('Invalid or ungrounded objective plan.');
  seen.add(objective.id);return {...objective,dependsOn:[...objective.dependsOn]};
 });
}
