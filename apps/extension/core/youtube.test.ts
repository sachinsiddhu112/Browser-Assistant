import {describe,it,expect,vi} from 'vitest';
import {readYouTubeChoices,sameYouTubeDestination} from './youtube';
describe('YouTube destination verification',()=>{
 const search='https://www.youtube.com/results?search_query=Casa%20Tupka%20Honey%20Singh';
 it('accepts a rewritten URL only for the same query on the same origin',()=>{
  expect(sameYouTubeDestination('https://www.youtube.com/results?sp=filter&search_query=Casa+Tupka+Honey+Singh',search)).toBe(true);
  expect(sameYouTubeDestination('https://www.youtube.com/results?search_query=Something+else',search)).toBe(false);
  expect(sameYouTubeDestination(search+'&search_query=Other',search)).toBe(false);
  expect(sameYouTubeDestination(search.replace('www.youtube.com','www.youtube.com.example.org'),search)).toBe(false);
  expect(sameYouTubeDestination(search.replace('/results','/watch'),search)).toBe(false);
 });
 it('requires the selected video, not a playlist or a different ID',()=>{
  const watch='https://www.youtube.com/watch?v=abcdefghijk';
  expect(sameYouTubeDestination(watch+'&si=test',watch)).toBe(true);
  expect(sameYouTubeDestination(watch+'&list=other',watch)).toBe(false);
  expect(sameYouTubeDestination(watch.replace('abcdefghijk','lmnopqrstuv'),watch)).toBe(false);
 });
});


it('keeps rendered rank slots when a card has an unsafe, duplicate or invalid link',()=>{
 const url='https://www.youtube.com/results?search_query=clips';
 const rows=[
  ['https://www.youtube.com/watch?v=abcdefghijk','First'],
  ['https://example.com/video','Unsafe'],
  ['https://www.youtube.com/watch?v=abcdefghijk','Duplicate'],
  ['http://[','Malformed'],
  ['https://www.youtube.com/watch?v=44444444444','Fifth'],
 ];
 const visible={getClientRects:()=>[{width:100,height:20}],getBoundingClientRect:()=>({bottom:20,top:0,right:100,left:0}),closest:()=>null};
 vi.stubGlobal('document',{querySelectorAll:()=>rows.map(([href,textContent])=>({...visible,querySelectorAll:()=>[
  {...visible,href,textContent,id:'video-title'},
 ]}))});
 vi.stubGlobal('getComputedStyle',()=>({visibility:'visible'}));
 vi.stubGlobal('location',{href:url,origin:'https://www.youtube.com',pathname:'/results'});
 try{
  expect(readYouTubeChoices('clips',false,24,true)).toEqual([
   {id:'abcdefghijk',title:'First',position:1},{id:'44444444444',title:'Fifth',position:5},
  ]);
  expect(readYouTubeChoices('different',false,24,true)).toEqual([]);
 }finally{vi.unstubAllGlobals()}
});
