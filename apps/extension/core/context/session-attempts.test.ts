import {expect,it} from 'vitest';
import {interruptedGuidedAttempts,SessionAttempts} from './session-attempts';
import type {JournalEvent} from './contracts';

const scope={taskId:'fixture-task',conversationId:'fixture-chat',turnId:'fixture-turn'};
const objective={id:'o1',requirement:'draft',dependsOn:[]};
const attempt=(change:Partial<JournalEvent>={}):JournalEvent=>({taskId:scope.taskId,actionId:1,objectiveId:'o1',operation:'draft',
 objectives:[objective],phase:'dispatching',...change});

it('records intent before effects and prevents a second dispatch after verified or uncertain state',()=>{
 const ledger=new SessionAttempts(scope);
 ledger.record(attempt());
 expect(ledger.snapshot().attempts).toEqual([expect.objectContaining({phase:'dispatching',actionId:1})]);
 expect(()=>ledger.record(attempt({actionId:2}))).toThrow(/may already have run/);
 expect(()=>ledger.record(attempt({phase:'verified',operation:'send_prompt'}))).toThrow(/does not match/);
 ledger.record(attempt({phase:'verified'}));
 expect(()=>ledger.record(attempt({actionId:2}))).toThrow(/already ran/);
 const uncertain=new SessionAttempts(scope);
 uncertain.record(attempt());
 uncertain.record(attempt({phase:'uncertain'}));
 expect(()=>uncertain.record(attempt({actionId:2,objectiveRevision:2}))).toThrow(/may already have run/);
});

it('allows a safe pre-dispatch retry, keeps objective slots independent, and saves no arguments',()=>{
 const ledger=new SessionAttempts(scope);
 ledger.record(attempt());
 ledger.record(attempt({phase:'not_dispatched'}));
 const second=attempt({actionId:2,objectiveRevision:2});
 ledger.record(second);
 ledger.record({...second,phase:'verified'});
 ledger.record(attempt({actionId:3,objectiveId:'o2',objectives:[objective,{...objective,id:'o2'}]}));
 expect(ledger.snapshot().attempts.map(x=>x.phase)).toEqual(['not_dispatched','verified','dispatching']);
 expect(JSON.stringify(ledger.snapshot())).not.toMatch(/objectives|revision.*criteria|conversationId|turnId/);
});

it('blocks dependent actions until objective-level evidence is verified',()=>{
 const ledger=new SessionAttempts(scope);
 const graph=[objective,{id:'o2',requirement:'send_prompt',dependsOn:['o1']}];
 const second=attempt({actionId:2,objectiveId:'o2',operation:'send_prompt',objectives:graph});
 expect(()=>ledger.record(second)).toThrow(/required objective/);
 const first=attempt({objectives:graph});
 ledger.record(first);ledger.record({...first,phase:'verified',objectiveVerified:true});
 expect(()=>ledger.record(second)).not.toThrow();
});

it('permits only two verified section navigations without crediting the summary itself',()=>{
 const scope={taskId:crypto.randomUUID(),turnId:crypto.randomUUID(),conversationId:crypto.randomUUID()};
 const journal=new SessionAttempts(scope);
 const event={taskId:scope.taskId,actionId:1,operation:'section_link_open',objectiveId:'o1',
  objectives:[{id:'o1',requirement:'summarize_page',dependsOn:[]}],phase:'dispatching' as const};
 journal.record(event);
 expect(()=>journal.record({...event,phase:'verified',objectiveVerified:true})).toThrow(/scope/);
 journal.record({...event,phase:'verified'});
 journal.record({...event,actionId:2});
 journal.record({...event,actionId:2,phase:'verified'});
 expect(()=>journal.record({...event,actionId:3})).toThrow(/navigation limit/);
 expect(journal.snapshot().attempts.every(row=>!row.objectiveVerified)).toBe(true);
});

it.each(['draft','send_prompt','select_option','expand','tab_close','mail_next','mail_thread_open'])(
 'does not authorize a second %s merely because the same objective was revised',operation=>{
  const ledger=new SessionAttempts(scope);
  const first=attempt({operation});
  ledger.record(first);
  ledger.record({...first,phase:'verified'});
  expect(()=>ledger.record({...first,actionId:2,objectiveRevision:2})).toThrow(/already ran/);
  expect(ledger.snapshot().attempts).toHaveLength(1);
 });

it('cannot downgrade an uncertain effect into a safe retry or dispatch an unrelated objective around it',()=>{
 const ledger=new SessionAttempts(scope);
 const first=attempt({operation:'send_prompt',objectives:[objective,{...objective,id:'o2'}]});
 ledger.record(first);
 ledger.record({...first,phase:'uncertain'});
 expect(()=>ledger.record({...first,phase:'not_dispatched'})).toThrow(/does not match/);
 expect(()=>ledger.record({...first,actionId:2,objectiveId:'o2',operation:'open_link'})).toThrow(/may already have run/);
 expect(ledger.snapshot().attempts).toEqual([expect.objectContaining({actionId:1,phase:'uncertain'})]);
});

it.each([['discovery_scroll','list_items'],['discovery_scroll','summarize_page'],['mail_page_advance','mail_applications']])(
 'keeps %s within the %s objective and does not let it verify that read', (operation,requirement)=>{
  const ledger=new SessionAttempts(scope);
  expect(()=>ledger.record(attempt({operation}))).toThrow(/scope/);
  const first=attempt({operation,objectives:[{...objective,requirement}]});
  ledger.record(first);
  expect(()=>ledger.record({...first,phase:'verified',objectiveVerified:true})).toThrow(/scope/);
  ledger.record({...first,phase:'verified'});
  ledger.record({...first,actionId:2});
  ledger.record({...first,actionId:2,phase:'not_dispatched'});
  expect(()=>ledger.record({...first,actionId:3})).toThrow(/limit/);
  expect(ledger.snapshot().attempts.every(row=>!row.objectiveVerified)).toBe(true);
 });

it.each(['tab','undo_tab'])('accepts separate explicit %s objectives without allowing revision-based redispatch',operation=>{
 const ledger=new SessionAttempts(scope);
 const graph=[{id:'o1',requirement:'tab',dependsOn:[]},{id:'o2',requirement:'tab',dependsOn:['o1']}];
 const first=attempt({operation,objectives:graph});
 ledger.record(first);
 ledger.record({...first,phase:'verified',objectiveVerified:true});
 expect(()=>ledger.record({...first,actionId:2,objectiveRevision:2})).toThrow(/already ran/);
 const second=attempt({operation,actionId:2,objectiveId:'o2',objectives:graph});
 expect(()=>ledger.record(second)).not.toThrow();
});

it('seals an interrupted browser dispatch and leaves verified receipts intact',()=>{
 const ledger=new SessionAttempts(scope);
 const first=attempt({operation:'guided_scroll'}),second=attempt({actionId:2,operation:'guided_open_link'});
 ledger.record(first);
 ledger.record({...first,phase:'verified'});
 ledger.record(second);
 expect(ledger.interrupt().attempts.map(row=>row.phase)).toEqual(['verified','uncertain']);
 expect(()=>ledger.record({...second,phase:'not_dispatched'})).toThrow(/does not match/);
 expect(()=>ledger.record({...second,actionId:3})).toThrow(/may already have run/);
});

it('seals a persisted guided reservation without restoring arguments or reviews',()=>{
 const row={taskId:scope.taskId,actionId:1,objectiveId:'o1',objectiveRevision:1,operation:'guided_fill',phase:'dispatching',value:'private'};
 expect(interruptedGuidedAttempts({taskId:scope.taskId,attempts:[row]},scope.taskId)).toEqual({
  taskId:scope.taskId,attempts:[{taskId:scope.taskId,actionId:1,objectiveId:'o1',objectiveRevision:1,operation:'guided_fill',phase:'uncertain'}],
 });
 expect(interruptedGuidedAttempts({taskId:scope.taskId,attempts:[row]},'other')).toBeUndefined();
 expect(interruptedGuidedAttempts({taskId:scope.taskId,attempts:[{...row,operation:'play_media'}]},scope.taskId)).toBeUndefined();
});


it('recovers an interrupted simple router receipt only from its own lane',()=>{
 const row={taskId:scope.taskId,actionId:1,objectiveId:'o1',objectiveRevision:1,operation:'router_navigate',phase:'dispatching',target:'private'};
 const snapshot={taskId:scope.taskId,attempts:[row]};
 expect(interruptedGuidedAttempts(snapshot,scope.taskId)).toBeUndefined();
 expect(interruptedGuidedAttempts(snapshot,scope.taskId,'router')).toEqual({
  taskId:scope.taskId,attempts:[{taskId:scope.taskId,actionId:1,objectiveId:'o1',objectiveRevision:1,operation:'router_navigate',phase:'uncertain'}],
 });
});

it('requires verified tab-scoped preparation and preserves it when an attempted zoom is interrupted',()=>{
 const ledger=new SessionAttempts(scope);
 const graph=[{id:'o1',requirement:'router_zoom_settings',dependsOn:[]},{id:'o2',requirement:'router_zoom',dependsOn:['o1']}];
 const preparation=attempt({operation:'router_zoom_settings',objectives:graph});
 const zoom=attempt({actionId:2,objectiveId:'o2',operation:'router_zoom',objectives:graph});
 ledger.record(preparation);
 expect(()=>ledger.record(zoom)).toThrow(/required objective/);
 ledger.record({...preparation,phase:'verified',objectiveVerified:true});
 ledger.record(zoom);
 expect(interruptedGuidedAttempts(ledger.snapshot(),scope.taskId,'router')?.attempts.map(row=>[row.operation,row.phase]))
  .toEqual([['router_zoom_settings','verified'],['router_zoom','uncertain']]);
});

it('records reviewed playback only after verified navigation, and preserves proved navigation across interruption',()=>{
 const ledger=new SessionAttempts(scope);
 const graph=[{id:'o1',requirement:'reviewed_video_navigate',dependsOn:[]},{id:'o2',requirement:'reviewed_media_play',dependsOn:['o1']}];
 const first=attempt({operation:'reviewed_video_navigate',objectives:graph});
 const play=attempt({actionId:2,objectiveId:'o2',operation:'reviewed_media_play',objectives:graph});
 expect(()=>ledger.record(play)).toThrow(/required objective/);
 ledger.record(first);
 ledger.record({...first,phase:'verified',objectiveVerified:true});
 ledger.record(play);
 const snapshot=ledger.snapshot();
 expect(interruptedGuidedAttempts({...snapshot,attempts:[snapshot.attempts[1]]},scope.taskId,'playback')).toBeUndefined();
 expect(interruptedGuidedAttempts(snapshot,scope.taskId,'router')).toBeUndefined();
 expect(interruptedGuidedAttempts({...snapshot,attempts:[snapshot.attempts[0],snapshot.attempts[0],snapshot.attempts[1]]},scope.taskId,'playback')).toBeUndefined();
 expect(interruptedGuidedAttempts({...snapshot,attempts:[snapshot.attempts[1],snapshot.attempts[0]]},scope.taskId,'playback')).toBeUndefined();
 expect(interruptedGuidedAttempts(snapshot,scope.taskId,'playback')?.attempts).toEqual([
  expect.objectContaining({operation:'reviewed_video_navigate',phase:'verified',objectiveVerified:true}),
  expect.objectContaining({operation:'reviewed_media_play',phase:'uncertain'}),
 ]);
});

it('limits the Gmail date search to one aux effect, including later revisions',()=>{
 const ledger=new SessionAttempts(scope);
 const first=attempt({operation:'mail_native_search',objectives:[{...objective,requirement:'mail_applications'}]});
 expect(()=>ledger.record({...first,objectives:[objective]})).toThrow(/scope/);
 ledger.record(first);
 expect(()=>ledger.record({...first,phase:'verified',objectiveVerified:true})).toThrow(/scope/);
 ledger.record({...first,phase:'verified'});
 expect(()=>ledger.record({...first,actionId:2,objectiveRevision:2})).toThrow(/limit/);
 expect(ledger.snapshot().attempts).toHaveLength(1);
});


it('blocks indirect dependents until a revised upstream objective has fresh verified evidence',()=>{
 const ledger=new SessionAttempts(scope);
 const graph=[{id:'o1',requirement:'navigate',dependsOn:[]},
  {id:'o2',requirement:'summarize_page',dependsOn:['o1']},
  {id:'o3',requirement:'open_link',dependsOn:['o2']}];
 const first=attempt({operation:'navigate',objectives:graph});
 const read=attempt({actionId:2,operation:'page_summary',objectiveId:'o2',objectives:graph});
 const revised={...first,actionId:3,objectiveRevision:2};
 ledger.record(first);ledger.record({...first,phase:'verified',objectiveVerified:true});
 ledger.record(read);ledger.record({...read,phase:'verified',objectiveVerified:true});
 ledger.record(revised);ledger.record({...revised,phase:'not_dispatched'});
 const dependent=attempt({actionId:4,operation:'open_link',objectiveId:'o3',objectives:graph});
 expect(()=>ledger.record(dependent)).toThrow(/required objective/);
 expect(()=>ledger.record({...first,actionId:4})).toThrow(/outdated objective revision/);
 const retry={...revised,actionId:4};
 ledger.record(retry);ledger.record({...retry,phase:'verified',objectiveVerified:true});
 expect(()=>ledger.record({...dependent,actionId:5,objectiveRevision:2})).toThrow(/required objective/);
 const reread={...read,actionId:5,objectiveRevision:2};
 ledger.record(reread);ledger.record({...reread,phase:'verified',objectiveVerified:true});
 expect(()=>ledger.record({...dependent,actionId:6,objectiveRevision:2})).not.toThrow();
});

it('does not treat an inherited receipt as current after a local revised attempt fails',()=>{
 const ledger=new SessionAttempts(scope,['o1']);
 const graph=[{id:'o1',requirement:'navigate',dependsOn:[]},
  {id:'o2',requirement:'open_link',dependsOn:['o1']}];
 const first=attempt({operation:'navigate',objectiveRevision:2,objectives:graph});
 ledger.record(first);ledger.record({...first,phase:'not_dispatched'});
 expect(()=>ledger.record(attempt({actionId:2,operation:'open_link',objectiveId:'o2',objectives:graph}))).toThrow(/required objective/);
});


it.each(['router_tab_new','router_mute','router_zoom_settings','router_zoom','router_navigate','router_history',
 'router_switch','router_type','router_scroll','site_lookup_open','site_lookup_close','research_tab_create',
 'research_navigate','application_tab_create','application_navigate','guided_scroll','guided_expand','guided_fill',
 'guided_profile_fill','guided_open_link'])('enforces one verified standalone %s dispatch per objective across revisions',operation=>{
 const ledger=new SessionAttempts(scope);
 const graph=[{id:'o1',requirement:operation,dependsOn:[]},{id:'o2',requirement:operation,dependsOn:['o1']}];
 const first=attempt({operation,objectives:graph});
 ledger.record(first);
 ledger.record({...first,phase:'verified',objectiveVerified:true});
 expect(()=>ledger.record({...first,actionId:2})).toThrow(/already ran/);
 expect(()=>ledger.record({...first,actionId:2,objectiveRevision:2})).toThrow(/already ran/);
 const separate={...first,actionId:2,objectiveId:'o2'};
 expect(()=>ledger.record(separate)).not.toThrow();
});

it('rejects out-of-order unused dispatch IDs but accepts the matching terminal receipt and a fresh ID',()=>{
 const ledger=new SessionAttempts(scope);
 const first=attempt({actionId:3});
 ledger.record(first);
 ledger.record({...first,phase:'not_dispatched'});
 expect(()=>ledger.record(attempt({actionId:2}))).toThrow(/outdated action identity/);
 const fresh=attempt({actionId:4});
 ledger.record(fresh);
 ledger.record({...fresh,phase:'verified'});
 expect(ledger.snapshot().attempts.map(row=>row.actionId)).toEqual([3,4]);
});

it('records zoom scope setup once without crediting the enclosing tab objective',()=>{
 const ledger=new SessionAttempts(scope),spec={id:'o1',requirement:'tab',dependsOn:[]};
 const setup=attempt({operation:'tab_zoom_settings',objectives:[spec]});
 ledger.record(setup);
 expect(()=>ledger.record({...setup,phase:'verified',objectiveVerified:true})).toThrow(/Invalid zoom setup/);
 ledger.record({...setup,phase:'verified'});
 expect(()=>ledger.record({...setup,actionId:2,objectiveRevision:2})).toThrow(/limit/);
 const factor={...setup,actionId:2,operation:'tab'};
 ledger.record(factor);
 ledger.record({...factor,phase:'verified',objectiveVerified:true});
 expect(ledger.snapshot().attempts.map(row=>row.objectiveVerified)).toEqual([undefined,true]);
});

it('does not let player arrival verify playback or authorize a consumer',()=>{
 const ledger=new SessionAttempts(scope);
 const objectives=[{id:'o1',requirement:'play_media',dependsOn:[]},{id:'o2',requirement:'summarize_page',dependsOn:['o1']}];
 const arrival=attempt({operation:'media_navigation',objectives});
 ledger.record(arrival);
 expect(()=>ledger.record({...arrival,phase:'verified',objectiveVerified:true})).toThrow(/Invalid media navigation/);
 ledger.record({...arrival,phase:'verified'});
 expect(()=>ledger.record({...arrival,actionId:2,objectiveRevision:2})).toThrow(/limit/);
 const child={...arrival,actionId:3,objectiveId:'o2',operation:'page_summary'};
 expect(()=>ledger.record(child)).toThrow(/required objective/);
 const play={...arrival,actionId:2,operation:'play_media'};
 ledger.record(play);
 ledger.record({...play,phase:'verified',objectiveVerified:true});
 expect(()=>ledger.record(child)).not.toThrow();
});
