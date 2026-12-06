import {expect,it} from 'vitest';
import {currentRankReference} from './structured-rank';
import {contextualOrdinal} from './item-catalog';
import {resolveRunTaskContext,resolveStructuredTurnIntent,resolveWorkingContext} from '../context/context-manager';
import {WorkingChat} from '../working-chat';

it.each([
 'Play video number four.',
 'Can you put on the fourth one from these video results?',
 'Start playing the video in position four.',
 'From these video results, could you begin playing the video at rank 4?',
 'In this tab, watch the video at position 4th please.',
 'Please, from these videos, put on the fourth one.',
])('binds the complete request to the same local video rank: %s',goal=>{
 expect(contextualOrdinal(goal)).toEqual({action:'play',position:4,scope:'current'});
});

it('does not even open the history store for a freshly scoped rank',async()=>{
 const goal='From these video results, put on the third one.';
 const stale=WorkingChat.parse({id:crypto.randomUUID(),turns:[{id:crypto.randomUUID(),input:'List the video results',note:{kind:'result',
  result:'An earlier list of visible videos.',collection:{id:crypto.randomUUID(),kind:'video_results',tabId:99,documentId:'old',
   sourceKey:'a'.repeat(64),createdAt:100,items:[{id:crypto.randomUUID(),identity:'b'.repeat(64),position:3}]}}}]});
 expect(resolveStructuredTurnIntent(stale,goal)).toMatchObject({relationship:'new_task',reference:{scope:'current_page'}});
 expect(resolveWorkingContext(stale,goal,{now:101,tabId:2,documentId:'current'})).toMatchObject({status:'none',candidates:[]});
 let accesses=0;
 await resolveRunTaskContext(stale,goal,{now:101},async()=>{accesses++;return undefined});
 expect(accesses).toBe(0);
 expect(currentRankReference('Open the item in position 3 on this page')).toEqual({action:'open',position:3,scope:'current'});
});

it.each([
 'Can you put on the fourth one?',
 'Can you put on four videos from these videos?',
 'Start playing four videos in this tab.',
 'Play the video in position 4 or 5.',
 'Watch the video in position 4rd.',
 'Watch the video in position -4.',
 'Put on the fourth one from the earlier results.',
 'Play video number four in a new tab.',
 'Do not put on the fourth one from these videos.',
 'Start playing the video at position four if it is safe.',
 'Put on the second one from these videos and open the third.',
 'Open the item at position four.',
 'On this page open the fourth video.',
])('does not repair an ambiguous, conflicting, or different action: %s',goal=>{
 expect(currentRankReference(goal)).toBeUndefined();
});
