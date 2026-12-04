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
 await page.locator('#catalog').evaluate(el=>el.replaceWith(el.cloneNode(true)));
 expect(await inspect(row)).toEqual({kind:'not_dispatched'});
 expect(await page.evaluate(()=>[scrollY,document.querySelector('#catalog')!.scrollTop])).toEqual([0,0]);
 const replacement=await inspect();
 expect(replacement.viewportKey).not.toBe(row.viewportKey);
 expect(await inspect(replacement)).toEqual({kind:'verified'});
 expect(await page.evaluate(()=>[scrollY,document.querySelector('#catalog')!.scrollTop])).toEqual([0,expect.any(Number)]);
 expect(await inspect()).toMatchObject({kind:'rendered',url:'https://example.com/redis'});
});

test('expands only the pinned lazy viewport and refuses an identical replacement',async({page})=>{
 const url='https://example.com/lazy';
 await page.route(url,route=>route.fulfill({contentType:'text/html',body:
  '<main><div id="list" style="height:100px;overflow-y:auto;position:relative"><a href="/intro">Introduction</a>'+
  '<div style="height:600px"></div></div><footer style="height:1600px">Footer</footer></main>'+
  '<script>document.querySelector("#list").addEventListener("scroll",function(){'+
  'this.insertAdjacentHTML("beforeend",\'<a href="/redis" style="position:absolute;top:130px">Redis guide</a>\');'+
  '},{once:true});</script>'}));
 await page.goto(url);
 await page.addScriptTag({content:'globalThis.findFixture=('+discoverRenderedExactLink.toString()+')'});
 const inspect=(approved:unknown=null)=>page.evaluate(({url,approved})=>
  (globalThis as any).findFixture(url,'Redis guide',approved,'title',true),{url,approved});
 const listing=await inspect();
 expect(listing).toMatchObject({kind:'missing',canExpand:true,expansionViewport:expect.stringMatching(/^container:/)});
 const approved={viewportKey:listing.expansionViewport,prefix:listing.prefix};
 expect(await inspect(approved)).toEqual({kind:'verified'});
 expect(await inspect()).toMatchObject({kind:'rendered',prefix:expect.arrayContaining(listing.prefix)});
 expect(await page.evaluate(()=>scrollY)).toBe(0);
 await page.reload();
 await page.addScriptTag({content:'globalThis.findFixture=('+discoverRenderedExactLink.toString()+')'});
 const initial=await inspect();
 await page.locator('#list').evaluate(el=>el.replaceWith(el.cloneNode(true)));
 expect(await inspect({viewportKey:initial.expansionViewport,prefix:initial.prefix})).toEqual({kind:'not_dispatched'});
 expect(await page.locator('#list').evaluate(el=>el.scrollTop)).toBe(0);
});

test('a staged follow-up scroll requires the complete confirmed census at dispatch',async({page})=>{
 const url='https://example.com/stages';
 await page.route(url,route=>route.fulfill({contentType:'text/html',body:
  '<main><div id="list" style="height:100px;overflow-y:auto"><a href="/initial">Initial guide</a>'+
  '<div style="height:800px"></div></div></main>'}));
 await page.goto(url);
 await page.addScriptTag({content:'globalThis.findFixture=('+discoverRenderedExactLink.toString()+')'});
 const inspect=(approved:unknown=null)=>page.evaluate(({url,approved})=>
  (globalThis as any).findFixture(url,'Missing guide',approved,'title',true),{url,approved});
 const initial=await inspect();
 expect(await inspect({viewportKey:initial.expansionViewport,prefix:initial.prefix})).toEqual({kind:'verified'});
 const list=page.locator('#list');
 await list.evaluate(el=>el.insertAdjacentHTML('beforeend','<a href="/new">New stage</a>'));
 const staged=await inspect();
 expect(staged).toMatchObject({kind:'missing',completePrefix:true,prefix:[initial.prefix[0],expect.any(String)]});
 const approved={viewportKey:staged.expansionViewport,prefix:staged.prefix,completePrefix:true};
 const before=await list.evaluate(el=>el.scrollTop);
 await list.evaluate(el=>el.insertAdjacentHTML('beforeend','<a href="/late">Late mutation</a>'));
 expect(await inspect(approved)).toEqual({kind:'not_dispatched'});
 expect(await list.evaluate(el=>el.scrollTop)).toBe(before);
 await list.evaluate(el=>el.lastElementChild!.remove());
 expect(await inspect(approved)).toEqual({kind:'verified'});
 expect(await list.evaluate(el=>el.scrollTop)).toBeGreaterThan(before);
});
