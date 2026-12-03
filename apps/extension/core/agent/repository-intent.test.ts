import {expect,it} from 'vitest';
import {repositoryComparisonScope} from './repository-intent';
const goal='Open GitHub in a new tab, search for NestJS repositories, identify three repositories with the most stars among the results, compare their descriptions, and open the repository with the highest star count.';
it('binds the exact repository workflow to its public query and one authorized tab',()=>{
 expect(repositoryComparisonScope(goal)).toEqual({query:'NestJS',placement:'new'});
 expect(repositoryComparisonScope(goal.replace('in a new tab','in this tab').replace('NestJS','Fastify'))).toEqual({query:'Fastify',placement:'current'});
});
it('cannot create repository ranking authority from weakened scope, private search, or appended actions',()=>{
 for(const outside of [goal.replace('three','five'),goal.replace('NestJS','private NestJS'),
  goal.replace('NestJS','NestJS is:private'),goal.replace('GitHub','GitLab'),
  goal.replace('among the results','across all of GitHub'),goal+' Then delete it.']){
  expect(repositoryComparisonScope(outside)).toBeUndefined();
 }
});
