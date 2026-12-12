import {expect,it,vi} from 'vitest';
import {dispatchPublicSearch,publicSearchDestination} from './public-search';
import {assertSiteAccess} from '../page-access';

vi.mock('../page-access',()=>({assertSiteAccess:vi.fn(async()=>{})}));

it('builds one URL and checks the exact engine, path and operand after navigation',()=>{
 const search=publicSearchDestination('google','Agents-Kart & React');
 expect(search.url).toBe('https://www.google.com/search?q=Agents-Kart%20%26%20React');
 expect(search.accepts('https://www.google.com/search?q=Agents-Kart+%26+React&sei=fixture')).toBe(true);
 expect(search.accepts(search.url+'&q=alternative')).toBe(false);
 expect(search.accepts('https://www.youtube.com/results?search_query=Agents-Kart+%26+React')).toBe(false);
 expect(search.accepts(search.url+'#another')).toBe(false);
});

it('dispatches only once after source validation and preserves background placement',async()=>{
 const tab={id:12,windowId:8,index:2,active:false};
 const adapter={createTab:vi.fn(async()=>tab),navigateTab:vi.fn()};
 const search=publicSearchDestination('youtube','Agents-Kart');
 const input={sourceId:7,windowId:8,placement:'background' as const,signal:new AbortController().signal};
 expect(await dispatchPublicSearch(adapter,search,{...input,revalidate:async()=>false})).toEqual({kind:'source_changed'});
 expect(adapter.createTab).not.toHaveBeenCalled();
 expect(await dispatchPublicSearch(adapter,search,{...input,revalidate:async()=>true})).toEqual({kind:'dispatched',tab});
 expect(assertSiteAccess).toHaveBeenLastCalledWith(search.url);
 expect(adapter.createTab).toHaveBeenCalledExactlyOnceWith(8,search.url,false);
 expect(adapter.navigateTab).not.toHaveBeenCalled();
});
