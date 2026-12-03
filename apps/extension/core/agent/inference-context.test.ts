import {expect,it} from 'vitest';
import type {AgentContext} from '@browser-assistant/shared';
import {objectiveCloudContext} from './inference-context';

const base:AgentContext={
 goal:'Open React documentation, then read my inbox',
 previous:'secret prior text',
 observation:{id:'fixture-observation',text:['private DOM'],elements:[{id:'e1',kind:'link',purpose:'search_result',label:'private label'}]},
 candidates:[{id:'site-1',label:'private candidate'},{id:'site-2',label:'unrelated candidate'}],
 history:[{kind:'draft',status:'verified',summary:'private summary'}],
 taskState:{objective:'page_task',phase:'start',readiness:'ready',availableActions:['navigate','draft','finish']},
 continuity:{recent:[{kind:'status'}]},
};

it('projects isolated navigation with only its bound alias and permitted action kinds',()=>{
 const result=objectiveCloudContext(base,'Open React documentation','navigation','site-1');
 expect(result).toMatchObject({goal:'Open React documentation',observation:{elements:[],canSend:false},
  history:[],candidates:[{id:'site-1'}],taskState:{availableActions:['navigate','finish']}});
 expect(JSON.stringify(result)).not.toMatch(/inbox|draft"|private|unrelated|secret|"continuity"/i);
});

it('retains only approved public result metadata and verified search evidence for the result objective',()=>{
 const publicSearch={provider:'google' as const,items:[{id:'e1',title:'React Documentation',domain:'react.dev'}]};
 const result=objectiveCloudContext({...base,publicSearch},'Open the official documentation','search_selection');
 expect(result.publicSearch).toEqual(publicSearch);
 expect(result.history).toEqual([{kind:'search',status:'verified'}]);
 expect(result.observation.elements).toEqual([{id:'e1',kind:'link',purpose:'search_result'}]);
 expect(result.candidates).toEqual([]);
 expect(JSON.stringify(result)).not.toMatch(/inbox|private|unrelated|secret|"continuity"/i);
});

it('never forwards general local page title or headings into a scoped cloud context',()=>{
 const result=objectiveCloudContext({...base,observation:{...base.observation,page:{title:'Local title',headings:['Private heading']}}},'Open documentation','scoped');
 expect(JSON.stringify(result)).not.toMatch(/Local title|Private heading/);
});
