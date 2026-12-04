import {expect,test} from '@playwright/test';
import {discoverRenderedExactLink} from '../../apps/extension/core/agent/named-discovery';

test('reveals a distinct descriptive match only in the trusted nested scroller',async({page})=>{
 const url='https://example.com/catalog';
 await page.route(url,route=>route.fulfill({contentType:'text/html',body:
  '<main><div id="catalog" style="height:100px;overflow-y:auto"><div style="height:220px">Older content</div>'+
  '<a href="https://example.com/redis">Guide to Redis persistence in practice</a>'+
  '<div style="height:300px">Later content</div></div><footer style="height:1600px">Footer</footer></main>'}));
 await page.goto(url);
 await page.addScriptTag({content:'globalThis.findFixture=('+discoverRenderedExactLink.toString()+')'});
 const inspect=(approved:unknown=null)=>page.evaluate(({url,approved})=>
  (globalThis as any).findFixture(url,'Redis persistence',approved,'description',true),{url,approved});
 const row=await inspect();
 expect(row).toMatchObject({kind:'offscreen',url:'https://example.com/redis',direction:'down',viewportKey:expect.stringMatching(/^container:/)});
 expect(await inspect({...row,viewportKey:'document'})).toEqual({kind:'not_dispatched'});
 expect(await page.evaluate(()=>[scrollY,document.querySelector('#catalog')!.scrollTop])).toEqual([0,0]);
 expect(await inspect(row)).toEqual({kind:'verified'});
 expect(await page.evaluate(()=>[scrollY,document.querySelector('#catalog')!.scrollTop])).toEqual([0,expect.any(Number)]);
 expect(await inspect()).toMatchObject({kind:'rendered',url:'https://example.com/redis'});
});
