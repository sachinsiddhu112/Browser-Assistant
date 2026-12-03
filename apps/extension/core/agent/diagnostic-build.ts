import type {Diagnostic} from './diagnostics';

export function buildCommitIdentity(value:unknown){
 return typeof value==='string'&&/^[a-f0-9]{40}$/i.test(value)?value.toLowerCase():undefined;
}

export function diagnosticBuildReport(extensionVersion:string,buildCommit:unknown,events:readonly Diagnostic[]){
 const commit=buildCommitIdentity(buildCommit);
 return {extensionVersion,buildCommit:commit??null,buildCommitStatus:commit?'verified_checkout':'unavailable',
  clientContractVersion:1 as const,events};
}
