import {expect,it,vi} from 'vitest';
import {getCurrentTabDetails,requestsCurrentTabDetails} from './current-tab-details';

it('identifies the visible YouTube tab locally and never returns its URL',async()=>{
 const listTabs=vi.fn(async()=>[{id:7,windowId:4,index:0,active:true,url:'https://www.youtube.com/watch?v=private-query',title:'NestJS tutorial'}]);
 expect(requestsCurrentTabDetails('What is the current page or tab?')).toBe(true);
 expect(requestsCurrentTabDetails('What is the capital of India?')).toBe(false);
 expect(requestsCurrentTabDetails('Open the current tab in another window')).toBe(false);
 expect(await getCurrentTabDetails(4,{listTabs})).toBe('You’re on YouTube. Tab title: NestJS tutorial.');
 expect(listTabs).toHaveBeenCalledWith({active:true,windowId:4});
});

it('withholds details when selection changes during lookup',async()=>{
 const listTabs=vi.fn().mockResolvedValueOnce([{id:1,windowId:4}]).mockResolvedValueOnce([{id:2,windowId:4}]);
 expect(await getCurrentTabDetails(4,{listTabs})).toContain('couldn’t confirm');
});
