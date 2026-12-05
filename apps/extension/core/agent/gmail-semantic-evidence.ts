import {z} from 'zod';

export type MailBodyCandidate={day:string;excerpts:string[]};

const result=z.object({
 classification:z.literal('application_received'),
 employer:z.string().min(2).max(80),
 employerRef:z.number().int().min(0).max(7),
 confirmationRef:z.number().int().min(0).max(7),
}).strict();

export const mailEvidenceFormat={type:'object',additionalProperties:false,required:['classification','employer','employerRef','confirmationRef'],
 properties:{classification:{enum:['application_received','uncertain']},employer:{type:'string',maxLength:80},
  employerRef:{type:'integer',minimum:0,maximum:7},confirmationRef:{type:'integer',minimum:0,maximum:7}}};

const receipt=/\b(?:acknowledge receipt of your (?:job )?application|your (?:job )?application (?:is now (?:with|in)|reached) (?:our|the) (?:hiring|recruitment) (?:team|queue)|thank you for (?:applying|your (?:job )?application)|we (?:have )?received your (?:job )?application|application (?:received|submitted))\b/i;
const employerField=/(?:^|[.!?]\s+)(?:hiring (?:organisation|organization|company|employer)|prospective employer|organisation hiring|organization hiring)\s*[:–—-]\s*([^.!?\n]{2,80})(?=[.!?]|$)/gi;
const normalize=(name:string)=>name.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();

export function verifyMailSemanticEvidence(raw:string,candidate:MailBodyCandidate,day:string){
 if(candidate.day!==day||raw.length>600||!candidate.excerpts.length||candidate.excerpts.length>8)return;
 let parsed:unknown;
 try{parsed=JSON.parse(raw)}catch{return}
 const validation=result.safeParse(parsed);
 if(!validation.success)return;
 const {employer,employerRef,confirmationRef}=validation.data;
 const key=normalize(employer);
 const receiptLine=candidate.excerpts[confirmationRef],employerLine=candidate.excerpts[employerRef];
 if(!receiptLine||!employerLine||!receipt.test(receiptLine)||
    !/^\p{L}[\p{L}\p{M}\p{N} &.'’(),-]{1,79}$/u.test(employer)||
    /\b(?:linkedin|indeed|workday|greenhouse|lever|naukri|ashby|smartrecruiters|gmail|outlook|job board|recruitment platform|our company|hiring team)\b/i.test(employer))return;
 const names=(line:string)=>[...line.matchAll(employerField)].map(match=>match[1].trim());
 const all=candidate.excerpts.flatMap(names);
 if(!all.length||all.some(name=>normalize(name)!==key))return;
 return names(employerLine).find(name=>normalize(name)===key);
}
