import {afterEach,expect,it,vi} from 'vitest';
import {LocalReasoner,reasonOverLocalEvidence} from './conversation-local-model';
afterEach(()=>vi.unstubAllGlobals());
it('uses the same typed executor locally, retains follow-up text and refuses automatic replay of uncertainty',async()=>{
 const prompt=vi.fn().mockResolvedValueOnce(JSON.stringify({type:'tool',call:{id:'local-1',name:'observe',args:{}}})).mockResolvedValueOnce(JSON.stringify({type:'answer',text:'Observed a public heading.'})).mockResolvedValueOnce(JSON.stringify({type:'tool',call:{id:'local-2',name:'click',args:{ref:'e1',snapshot:'s1'}}}));
 const destroy=vi.fn();
 vi.stubGlobal('LanguageModel',{availability:async()=> 'available',create:async()=>({prompt,destroy})});
 const execute=vi.fn().mockResolvedValueOnce({id:'local-1',status:'ok',observation:{text:'heading'}}).mockResolvedValueOnce({id:'local-2',status:'uncertain',observation:{text:'unknown'}});
 const reasoner=new LocalReasoner(),signal=new AbortController().signal;
 expect(await reasoner.run('Read this page',undefined,execute,signal)).toBe('Observed a public heading.');
 expect(await reasoner.run('Click that',undefined,execute,signal)).toContain('Nothing was automatically repeated');
 expect(execute).toHaveBeenCalledTimes(2);expect(prompt.mock.calls[2][0]).toContain('Observed a public heading');expect(destroy).toHaveBeenCalledTimes(2);
});
it('private follow-ups use only previously obtained evidence and have no browser tools',async()=>{
 const prompt=vi.fn(async()=> 'Private summary'),destroy=vi.fn();
 vi.stubGlobal('LanguageModel',{availability:async()=> 'available',create:async()=>({prompt,destroy})});
 expect(await reasonOverLocalEvidence('Explain it',[{user:'Read local preview',answer:'Private preview'}],new AbortController().signal)).toBe('Private summary');
 expect(prompt).toHaveBeenCalledWith(expect.stringContaining('Private preview'),expect.any(Object));expect(destroy).toHaveBeenCalledOnce();
});
