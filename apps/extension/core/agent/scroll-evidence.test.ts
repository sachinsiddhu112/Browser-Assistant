import {afterEach,expect,it,vi} from 'vitest';
import {scrollObservedDocument} from './semantic-page';

const url='https://example.com/docs';
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals()});

function page({offset=0,height=2400,dialog=false}:{offset?:number;height?:number;dialog?:boolean}={}){
 vi.useFakeTimers();
 vi.stubGlobal('location',{href:url});
 vi.stubGlobal('innerHeight',800);
 vi.stubGlobal('scrollY',offset);
 vi.stubGlobal('document',{visibilityState:'visible',scrollingElement:{scrollHeight:height},querySelector:()=>dialog?{}:null});
 vi.stubGlobal('matchMedia',()=>({matches:true}));
 const move=vi.fn();
 vi.stubGlobal('scrollBy',move);
 return move;
}
it('does not dispatch at the document boundary or under a modal',async()=>{
 const atEnd=page({offset:1600});
 expect(await scrollObservedDocument(url,'down')).toBe('not_dispatched');
 expect(atEnd).not.toHaveBeenCalled();
 const blocked=page({dialog:true});
 expect(await scrollObservedDocument(url,'down')).toBe('not_dispatched');
 expect(blocked).not.toHaveBeenCalled();
});
it('settles a dispatched scroll without proven movement as uncertain',async()=>{
 const move=page();
 const result=scrollObservedDocument(url,'down');
 await vi.runAllTimersAsync();
 expect(await result).toBe('uncertain');
 expect(move).toHaveBeenCalledTimes(1);
});
it('verifies directed movement only on the same route',async()=>{
 const move=page({offset:1000});
 move.mockImplementation(()=>vi.stubGlobal('scrollY',250));
 const good=scrollObservedDocument(url,'up');
 await vi.runAllTimersAsync();
 expect(await good).toBe('verified');
 move.mockImplementation(()=>{vi.stubGlobal('scrollY',150);vi.stubGlobal('location',{href:url+'/moved'})});
 const moved=scrollObservedDocument(url,'up');
 await vi.runAllTimersAsync();
 expect(await moved).toBe('uncertain');
});
