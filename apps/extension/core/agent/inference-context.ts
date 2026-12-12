import type {AgentContext} from '@browser-assistant/shared';
import type {objectiveInferenceRoute} from './data-policy';

type CloudLane=Exclude<ReturnType<typeof objectiveInferenceRoute>['cloud'],'none'>;

/** Keep the focused subgoal separate from task context even before transport redaction. */
export function objectiveCloudContext(context:AgentContext,goal:string,lane:CloudLane,candidate?:string):AgentContext{
 if(lane==='legacy')return {...context,goal};
 const {id,elements,items,resolvedItem,canSend}=context.observation;
 const {publicSearch}=context;
 const safeItems=items?.map(item=>({...item,title:''}));
 const actions=lane==='navigation'?['navigate','ask','finish','wait']:lane==='search_selection'?['open_link','resolve_item','ask','finish','wait']:undefined;
 const taskState=context.taskState&&actions?{...context.taskState,
  availableActions:context.taskState.availableActions.filter(action=>actions.includes(action)),
  completedActions:context.taskState.completedActions?.filter(action=>actions.includes(action)),
 }:context.taskState;
 const scope={goal,...(lane==='scoped'&&context.clarification?{clarification:context.clarification}:{}),...(lane==='scoped'&&context.tabs?{tabs:context.tabs}:{}),draftPending:context.draftPending,recovery:context.recovery,taskState};
 if(lane==='navigation')return {...scope,observation:{id,elements:[],canSend:false},history:[],
  draftPending:false,candidates:context.candidates.filter(c=>c.id===candidate).map(c=>({id:c.id}))};
 if(lane==='search_selection'){
  const eligible=new Set(publicSearch?.items.map(item=>item.id));
  return {...scope,observation:{id,elements:elements.filter(e=>eligible.has(e.id)).map(({id,kind,purpose})=>({id,kind,purpose})),
   items:safeItems?.filter(i=>eligible.has(i.id)),resolvedItem:resolvedItem&&eligible.has(resolvedItem)?resolvedItem:undefined,canSend:false},
   draftPending:false,publicSearch,candidates:[],history:[{kind:'search',status:'verified'}]};
 }
 const history=context.history.some(h=>h.kind==='search'&&h.status==='verified')&&publicSearch?[{kind:'search',status:'verified' as const}]:[];
 return {...scope,observation:{id,elements:elements.map(({id,kind,purpose})=>({id,kind,purpose})),items:safeItems,resolvedItem,canSend},
  candidates:context.candidates.map(({id})=>({id})),history,publicSearch};
}
