import {expect,it} from 'vitest';
import {catalogRankingIntent,rankObservedCatalog} from './catalog-ranking';

it('requires an explicit local ranking metric without granting navigation or site-wide coverage',()=>{
 expect(catalogRankingIntent('Identify the cheapest product on this page')).toBe('lowest_price');
 expect(catalogRankingIntent('Show me the repository with the most stars on this page')).toBe('highest_stars');
 expect(catalogRankingIntent('Show me the cheapest product across this site')).toBeUndefined();
 expect(catalogRankingIntent('Identify the cheapest product on this page and open it')).toBeUndefined();
});

it('requires identical ordered evidence and a unique winner',()=>{
 const entry=(title:string,value:number)=>({card:title,node:title,link:title,title,url:'https://example.com/'+title,unit:'USD',value});
 const observed={root:'collection',entries:[entry('A',2499),entry('B',1999)]};
 expect(rankObservedCatalog(observed,structuredClone(observed),'lowest_price')?.winner.title).toBe('B');
 expect(rankObservedCatalog(observed,{...observed,root:'replacement'},'lowest_price')).toBeUndefined();
 expect(rankObservedCatalog(observed,{...observed,entries:[...observed.entries].reverse()},'lowest_price')).toBeUndefined();
 const tied={...observed,entries:[entry('A',1999),entry('B',1999)]};
 expect(rankObservedCatalog(tied,tied,'lowest_price')).toBeUndefined();
});
