import {groundedDestination} from './site-resolver';

export type RepositoryComparisonScope={query:string;placement:'new'|'current'};

/** Narrow authority for ranking and comparing the repositories rendered in a
 * public search, not a claim about GitHub's entire catalog or a model choice. */
export function repositoryComparisonScope(goal:string):RepositoryComparisonScope|undefined{
 const site=groundedDestination(goal);
 if(site?.key!=='github'||!site.follow||site.literal||
    /\b(?:not|never|unless|except|instead|private|my|our|token|password|credentials)\b/i.test(goal))return;
 const clauses=site.follow.trim().replace(/[.!?]+$/,'').split(/[,;]\s*(?:(?:and\s+)?then\s+|and\s+)?|\s+(?:and then|then)\s+/i);
 if(clauses.length!==4)return;
 const query=/^(?:search|look up)\s+for\s+([\p{L}\p{N}][\p{L}\p{N}_.+ -]{0,79}?)\s+repositories$/iu.exec(clauses[0])?.[1];
 if(!query||!/^(?:identify|find|list|show)\s+(?:the\s+)?(?:three|3)\s+repositories\s+with\s+the\s+most\s+stars\s+(?:among|in|from)\s+(?:the\s+)?(?:rendered\s+|visible\s+)?results$/i.test(clauses[1])||
    !/^compare\s+(?:(?:their|the)\s+)?descriptions$/i.test(clauses[2])||
    !/^(?:open|visit)\s+(?:the\s+)?repository\s+with\s+the\s+highest\s+star\s+count$/i.test(clauses[3]))return;
 return {query,placement:site.tab};
}
