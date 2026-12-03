import {expect,it} from 'vitest';
import {buildCommitIdentity,diagnosticBuildReport} from './diagnostic-build';

it('reports a full source revision and a versioned diagnostic envelope',()=>{
 const sha='a67b06c6c1136ac636ff530f52b562e914edc26d';
 expect(diagnosticBuildReport('0.11.0',sha.toUpperCase(),[])).toEqual({
  extensionVersion:'0.11.0',buildCommit:sha,buildCommitStatus:'verified_checkout',clientContractVersion:1,events:[],
 });
});
it.each([null,undefined,'a67b06c', 'https://example.org/private', 'a'.repeat(41),{sha:'a'.repeat(40)}])('never exports an unverified build identifier: %s',value=>{
 expect(buildCommitIdentity(value)).toBeUndefined();
 expect(diagnosticBuildReport('0.11.0',value,[])).toMatchObject({buildCommit:null,buildCommitStatus:'unavailable'});
});
