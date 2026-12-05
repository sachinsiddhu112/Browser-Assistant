import {describe,expect,it} from 'vitest';
import {TaskState} from './task-state';

describe('prompt drafting and reviewed submission objectives',()=>{
 const start='Open ChatGPT in a new tab, type a prompt asking it to write a morning post for X under 280 characters';
 it('requires drafting and submitting exactly once before response verification',()=>{
  const planned=new TaskState(start+', submit it, and verify that a response is generated.',[],{requiredNavigation:true});
  expect(planned.required).toEqual(['navigate','draft','send_prompt']);
 });
 it('does not convert a draft-only or negated request into an authorized send',()=>{
  for(const suffix of ['', ', do not submit it.', ', never submit it, and verify that a response is generated.']){
   expect(new TaskState(start+suffix,[],{requiredNavigation:true}).required).not.toContain('send_prompt');
  }
 });
});

it('gives a grounded ordinal action precedence over a bare destination heuristic',()=>{
 const task=new TaskState('Open the fourth item in this tab',[],{
  requiredNavigation:true,ordinalDiscovery:true,contextualAction:'open_link',
 });
 expect(task.required).toEqual(['open_link']);
 expect(task.available({id:'catalog',elements:[{id:'link',kind:'link'}]},[])).toContain('scroll');
});
