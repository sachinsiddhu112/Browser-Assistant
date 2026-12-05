import {describe,expect,it} from 'vitest';
import {chatKey} from '../working-chat';
import {navigationProvenanceKey,matchesNavigationSourceScope,rememberNavigation,resolveNavigationSource,returnAndSelect,restorableSearch,restorationSite,witnessedCatalog,verifiesCatalogRank,type PublicCatalogSource} from './navigation-provenance';
import type {BoundItem} from '../agent/item-catalog';
describe('verified search restoration',()=>{
 it('parses a return followed by an explicit ordinal, never arbitrary effects',()=>{
  expect(returnAndSelect('No go back and open third one')).toMatchObject({action:'open',position:3,placement:'current'});
  expect(returnAndSelect('Return to the previous video results and play the second video')).toMatchObject({action:'play',position:2,sourceScope:'youtube'});
  const watch=returnAndSelect('Return to the earlier YouTube results and play the second video');
  expect(watch).toMatchObject({action:'play',position:2,sourceScope:'youtube'});
  expect(matchesNavigationSourceScope({engine:'youtube',url:'https://www.youtube.com/results?search_query=loop'},watch?.sourceScope)).toBe(true);
  expect(matchesNavigationSourceScope({engine:'google',url:'https://www.google.com/search?q=loop'},watch?.sourceScope)).toBe(false);
  expect(matchesNavigationSourceScope({engine:'page',sourceKey:'b'.repeat(64),sourceTabId:7,sourceDocumentId:'old'},
   returnAndSelect('Go back to the search results and open the second item')?.sourceScope)).toBe(false);
  for(const command of ['Do not go back and open third one','Go back and delete the third one','Go back and open third one and send a message'])expect(returnAndSelect(command)).toBeUndefined();
 });
 it('binds restoration to the exact same conversation, tab and destination document',async()=>{
  const chatId=crypto.randomUUID(),identity={chatId,taskId:crypto.randomUUID(),objectiveId:'o2',actionId:2};
  const data:Record<string,unknown>={[chatKey(1)]:{id:chatId}};
  const storage={get:async(keys:string[])=>Object.fromEntries(keys.map(k=>[k,data[k]])),set:async(items:Record<string,unknown>)=>{Object.assign(data,structuredClone(items))}};
  const source={tabId:3,url:'https://www.google.com/search?q=Agents-Kart',documentId:'source'};
  const destination={tabId:3,url:'https://agents-kart.com/',documentId:'dest'};
  await rememberNavigation(storage,1,identity,source,destination);
  expect(await resolveNavigationSource(storage,1,chatId,destination)).toEqual({url:source.url,engine:'google'});
  expect(JSON.stringify(data[navigationProvenanceKey(1)])).not.toContain(destination.url);
  expect(await resolveNavigationSource(storage,1,chatId,{...destination,documentId:'replacement'})).toBeUndefined();
  expect(await resolveNavigationSource(storage,1,chatId,{...destination,tabId:4})).toBeUndefined();
  expect(await resolveNavigationSource(storage,1,chatId,destination,Date.now()+16*60_000)).toBeUndefined();
  expect(await resolveNavigationSource(storage,1,crypto.randomUUID(),destination)).toBeUndefined();
 });
 it('does not retain private or filtered searches',()=>{
  for(const url of ['https://mail.google.com/mail/u/0/','https://www.google.com/search?q=my+medical+record','https://www.google.com/search?q=React&start=10','https://www.youtube.com/results?search_query=secret+token'])expect(restorableSearch(url)).toBeUndefined();
 });
});

it('admits only the exact validated search URL to the restoration lane',()=>{
 const source=restorableSearch('https://www.google.com/search?q=Agents-Kart');
 expect(restorationSite(source)).toEqual({url:source!.url,origin:'https://www.google.com',tab:'current'});
 expect(restorationSite({url:'https://www.google.com/search?q=React&start=10',engine:'google'})).toBeUndefined();
 expect(restorationSite({url:'https://www.google.com/search?q=React',engine:'youtube'})).toBeUndefined();
 expect(restorableSearch('https://www.google.com:8443/search?q=React')).toBeUndefined();
});

it('retains the original search tab for a separately opened result and rejects unrelated destinations',async()=>{
 const chatId=crypto.randomUUID(),identity={chatId,taskId:crypto.randomUUID(),objectiveId:'o2',actionId:2};
 const data:Record<string,unknown>={[chatKey(1)]:{id:chatId}};
 const storage={get:async(keys:string[])=>Object.fromEntries(keys.map(k=>[k,data[k]])),set:async(items:Record<string,unknown>)=>{Object.assign(data,structuredClone(items))}};
 const source={tabId:3,url:'https://www.google.com/search?q=React',documentId:'source'};
 const destination={tabId:4,url:'https://react.dev/',documentId:'destination'};
 await rememberNavigation(storage,1,identity,source,destination);
 expect(await resolveNavigationSource(storage,1,chatId,destination)).toEqual({url:source.url,engine:'google',sourceTabId:3,sourceDocumentId:'source'});
 expect(await resolveNavigationSource(storage,1,chatId,{...destination,tabId:5})).toBeUndefined();
 expect(await resolveNavigationSource(storage,1,chatId,{...destination,documentId:'changed'})).toBeUndefined();
 expect(await resolveNavigationSource(storage,1,chatId,{...destination,url:'https://react.dev/learn'})).toBeUndefined();
 expect(await resolveNavigationSource(storage,2,chatId,destination)).toBeUndefined();
 expect(await resolveNavigationSource(storage,1,chatId,destination,Date.now()+16*60_000)).toBeUndefined();
});

it('retains only metadata for a live, ordinary source tab and never stores a URL to replay it',async()=>{
 const chatId=crypto.randomUUID(),identity={chatId,taskId:crypto.randomUUID(),objectiveId:'o2',actionId:2};
 const data:Record<string,unknown>={[chatKey(1)]:{id:chatId}};
 const storage={get:async(keys:string[])=>Object.fromEntries(keys.map(k=>[k,data[k]])),set:async(items:Record<string,unknown>)=>{Object.assign(data,structuredClone(items))}};
 const source={tabId:3,url:'https://example.com/public/catalog',documentId:'source'};
 const destination={tabId:4,url:'https://example.com/article',documentId:'dest'};
 await rememberNavigation(storage,1,identity,source,destination);
 expect(await resolveNavigationSource(storage,1,chatId,destination)).toEqual({
  engine:'page',sourceKey:expect.stringMatching(/^[a-f0-9]{64}$/),sourceTabId:3,sourceDocumentId:'source',
 });
 expect(JSON.stringify(data[navigationProvenanceKey(1)])).not.toMatch(/public\/catalog|sourceUrl|article/);
 const unsafe={...destination,tabId:3,documentId:'another'};
 await rememberNavigation(storage,1,identity,source,unsafe);
 expect(await resolveNavigationSource(storage,1,chatId,unsafe)).toBeUndefined();
 await rememberNavigation(storage,1,identity,{...source,url:'https://example.com/private/catalog'},{...destination,tabId:5});
 expect(await resolveNavigationSource(storage,1,chatId,{...destination,tabId:5})).toBeUndefined();
 expect(returnAndSelect('Return to the previous page and open the second item')).toMatchObject({action:'open',position:2});
});

it('requires an exact same-tab destination proof, bounded rank evidence and a replay-eligible source',async()=>{
 const chatId=crypto.randomUUID(),identity={chatId,taskId:crypto.randomUUID(),objectiveId:'o2',actionId:2};
 const data:Record<string,unknown>={[chatKey(1)]:{id:chatId}};
 const storage={get:async(keys:string[])=>Object.fromEntries(keys.map(k=>[k,data[k]])),set:async(items:Record<string,unknown>)=>{Object.assign(data,structuredClone(items))}};
 const destination={tabId:3,url:'https://example.com/article',documentId:'destination'};
 const source={tabId:3,url:'https://example.com/catalog',documentId:'source'};
 const rankKeys=await witnessedCatalog(catalog());
 expect(rankKeys).toHaveLength(3);
 await rememberNavigation(storage,1,identity,source,destination,[]);
 expect(await resolveNavigationSource(storage,1,chatId,destination)).toBeUndefined();
 for(const path of ['/catalog?q=work','/catalog#chapter','/invite/abcdefg','/private/catalog','/my%2Dcatalog','/preview/0123456789abcdef0123456789abcdef']){
  await rememberNavigation(storage,1,identity,{...source,url:'https://example.com'+path},destination,rankKeys);
  expect(await resolveNavigationSource(storage,1,chatId,destination)).toBeUndefined();
 }
 await rememberNavigation(storage,1,identity,source,destination,rankKeys);
 const verified=await resolveNavigationSource(storage,1,chatId,destination);
 expect(verified).toEqual({engine:'public_catalog',url:source.url,sourceDocumentId:source.documentId,rankKeys});
 expect(JSON.stringify(data[navigationProvenanceKey(1)])).not.toMatch(/article|\/second|Second item/);
 expect(await resolveNavigationSource(storage,1,chatId,{...destination,documentId:'reloaded'})).toBeUndefined();
 expect(await resolveNavigationSource(storage,1,chatId,{...destination,url:'https://example.com/other'})).toBeUndefined();
 expect(await resolveNavigationSource(storage,1,chatId,destination,Date.now()+16*60_000)).toBeUndefined();
 expect(await resolveNavigationSource(storage,1,crypto.randomUUID(),destination)).toBeUndefined();
});

function catalog():BoundItem[]{
 return ['First','Second','Third'].map((title,index)=>({
  id:'e'+index,observationId:'old',kind:'link',title:title+' item',url:'https://example.com/'+title.toLowerCase(),
  position:index+1,groupId:'old group',collection:'content',
 }));
}
it('proves the entire ordinal prefix, not only the selected item, on the new document',async()=>{
 const items=catalog(),source:PublicCatalogSource={engine:'public_catalog',url:'https://example.com/catalog',sourceDocumentId:'old document',rankKeys:await witnessedCatalog(items)};
 const fresh=items.map(item=>({...item,id:item.id+'fresh',groupId:'new group',observationId:'new'}));
 expect(await verifiesCatalogRank(source,3,fresh)).toBe(true);
 expect(await verifiesCatalogRank(source,4,fresh)).toBe(false);
 expect(await verifiesCatalogRank(source,3,fresh.slice(1))).toBe(false);
 expect(await verifiesCatalogRank(source,3,fresh.map((item,index)=>index===0?{...item,title:'Different first item'}:item))).toBe(false);
 expect(await verifiesCatalogRank(source,3,fresh.map((item,index)=>index<2?{...item,position:2-index}:item))).toBe(false);
 expect(await verifiesCatalogRank(source,3,[...fresh,{...fresh[2],id:'e5',groupId:'ambiguous'}])).toBe(false);
 expect(await witnessedCatalog(fresh.map((item,index)=>index===2?{...item,url:fresh[0].url}:item))).toHaveLength(2);
});

it('binds the typed selecting action to the exact source/destination pair without storing the selected URL or title',async()=>{
 const chatId=crypto.randomUUID(),identity={chatId,taskId:crypto.randomUUID(),objectiveId:'o2',actionId:3};
 const data:Record<string,unknown>={[chatKey(1)]:{id:chatId}};
 const storage={get:async(keys:string[])=>Object.fromEntries(keys.map(k=>[k,data[k]])),set:async(items:Record<string,unknown>)=>{Object.assign(data,structuredClone(items))}};
 const source={tabId:3,url:'https://example.com/catalog',documentId:'source'};
 const destination={tabId:4,url:'https://example.com/second',documentId:'dest'};
 const receipt={operation:'open_link' as const,placement:'new' as const,rank:2,itemKey:(await witnessedCatalog(catalog()))[1],objectiveRevision:1};
 await rememberNavigation(storage,1,identity,source,destination,undefined,receipt);
 expect(await resolveNavigationSource(storage,1,chatId,destination)).toMatchObject({
  engine:'page',sourceTabId:3,sourceDocumentId:'source',receipt:{...receipt,taskId:identity.taskId,objectiveId:identity.objectiveId,actionId:identity.actionId},
 });
 expect(JSON.stringify(data[navigationProvenanceKey(1)])).not.toMatch(/\/second|Second item/);
 expect(await resolveNavigationSource(storage,1,chatId,{...destination,url:'https://example.com/replaced'})).toBeUndefined();
 await expect(rememberNavigation(storage,1,identity,source,destination,undefined,{...receipt,placement:'current'})).rejects.toThrow();
 await expect(rememberNavigation(storage,1,identity,source,destination,undefined,{...receipt,operation:'play_media'})).rejects.toThrow();
});

it('rejects a same-tab catalog restoration receipt whose selected rank was not witnessed',async()=>{
 const chatId=crypto.randomUUID(),identity={chatId,taskId:crypto.randomUUID(),objectiveId:'o2',actionId:2};
 const data:Record<string,unknown>={[chatKey(1)]:{id:chatId}};
 const storage={get:async(keys:string[])=>Object.fromEntries(keys.map(k=>[k,data[k]])),set:async(items:Record<string,unknown>)=>{Object.assign(data,structuredClone(items))}};
 const source={tabId:3,url:'https://example.com/catalog',documentId:'source'};
 const destination={tabId:3,url:'https://example.com/second',documentId:'destination'};
 const rankKeys=await witnessedCatalog(catalog());
 const receipt={operation:'open_link' as const,placement:'current' as const,rank:2,itemKey:rankKeys[1],objectiveRevision:1};
 await expect(rememberNavigation(storage,1,identity,source,destination,rankKeys,{...receipt,itemKey:rankKeys[0]})).rejects.toThrow();
 await expect(rememberNavigation(storage,1,identity,source,destination,rankKeys,{...receipt,rank:4})).rejects.toThrow();
 expect(await resolveNavigationSource(storage,1,chatId,destination)).toBeUndefined();
 await rememberNavigation(storage,1,identity,source,destination,rankKeys,receipt);
 expect(await resolveNavigationSource(storage,1,chatId,destination)).toMatchObject({engine:'public_catalog',receipt,rankKeys});
});

it('walks verified document edges to an explicitly requested earlier search without substituting a route',async()=>{
 const chatId=crypto.randomUUID();
 const data:Record<string,unknown>={[chatKey(1)]:{id:chatId}};
 const storage={get:async(keys:string[])=>Object.fromEntries(keys.map(k=>[k,data[k]])),
  set:async(items:Record<string,unknown>)=>{Object.assign(data,structuredClone(items))}};
 const search={tabId:1,url:'https://www.google.com/search?q=TypeScript',documentId:'search'};
 const guide={tabId:2,url:'https://example.com/guide',documentId:'guide'};
 const article={tabId:3,url:'https://example.org/article',documentId:'article'};
 const identity=()=>({chatId,taskId:crypto.randomUUID(),objectiveId:'o2',actionId:2});
 const collectionId=crypto.randomUUID();
 const receipt={operation:'open_link' as const,placement:'new' as const,rank:1,itemKey:'a'.repeat(64),objectiveRevision:1};
 await rememberNavigation(storage,1,identity(),search,guide,undefined,{...receipt,collectionId});
 await rememberNavigation(storage,1,identity(),guide,article,undefined,receipt);
 expect(await resolveNavigationSource(storage,1,chatId,article)).toMatchObject({engine:'page',sourceTabId:guide.tabId});
 const returned=await resolveNavigationSource(storage,1,chatId,article,Date.now(),'google');
 expect(returned).toMatchObject({engine:'google',sourceTabId:1,sourceDocumentId:'search',receipt:{collectionId}});
 expect(returned?.path).toHaveLength(2);
 expect(await resolveNavigationSource(storage,1,chatId,article,Date.now(),'youtube')).toBeUndefined();
 expect(await resolveNavigationSource(storage,1,chatId,{...article,documentId:'reloaded'},Date.now(),'google')).toBeUndefined();
 await rememberNavigation(storage,1,identity(),{...guide,documentId:'replacement'},article,undefined,receipt);
 expect(await resolveNavigationSource(storage,1,chatId,article,Date.now(),'google')).toBeUndefined();
});
