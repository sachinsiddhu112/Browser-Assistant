import {expect,it} from 'vitest';
import {readRouterReturn,routerReturnWitness} from './router-return';

const live={tabId:4,windowId:8,url:'https://www.youtube.com/',documentId:'visited-document'};
const row={tabId:4,windowId:8,previousUrl:'https://example.com/',destinationUrl:live.url,documentId:live.documentId,savedAt:100};

it('binds only the exact verified destination in the same tab, document and window',()=>{
 expect(readRouterReturn(row,live,200)).toEqual(row);
 for(const change of [{tabId:5},{windowId:9},{url:'https://www.youtube.com/feed'},{documentId:'replacement'}])
  expect(readRouterReturn(row,{...live,...change},200)).toBeUndefined();
 expect(readRouterReturn(row,live,99)).toBeUndefined();
 expect(readRouterReturn(row,live,900_101)).toBeUndefined();
});

it('does not retain protected, parameterized, or self-referential addresses',()=>{
 for(const previousUrl of ['https://mail.google.com/mail/u/0/','https://example.com/?secret=not-saved','https://example.com/profile',
   'https://example.com/#part','http://example.com/',live.url])
  expect(routerReturnWitness({...row,previousUrl})).toBeUndefined();
 expect(routerReturnWitness({...row,receipt:'unapproved-extra-field'})).toBeUndefined();
});
