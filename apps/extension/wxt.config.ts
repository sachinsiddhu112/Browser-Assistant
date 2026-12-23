import {execFileSync} from 'node:child_process';
import {realpathSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {buildCommitIdentity} from './core/agent/diagnostic-build';
import { defineConfig } from 'wxt';
import {PLANNER_HOST} from './core/cloud-config';
function checkedBuildCommit(){
 try{
  const cwd=realpathSync(fileURLToPath(new URL('../../',import.meta.url)));
  const git=(...args:string[])=>execFileSync('git',args,{cwd,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();
  if(realpathSync(git('rev-parse','--show-toplevel'))!==cwd)return;
  const sha=git('rev-parse','--verify','HEAD');
  const changed=git('status','--porcelain','--untracked-files=normal');
  return changed?undefined:buildCommitIdentity(sha);
 }catch{return undefined}
}
export default defineConfig({
 vite:()=>({define:{__ASSISTANT_BUILD_COMMIT__:JSON.stringify(checkedBuildCommit()??null)}}),
 modules:['@wxt-dev/module-react'],
 // Restore with the character UI: web_accessible_resources: [{resources:['companion-editor.html'],matches:['https://*/*','http://*/*']}]
 manifest:{version:'0.11.0',minimum_chrome_version:'116',content_security_policy:{extension_pages:"script-src 'self' 'wasm-unsafe-eval'; object-src 'self'"},name:'Browser Assistant',description:'User-controlled browser assistant',permissions:['activeTab','scripting','storage','sidePanel','identity','debugger'],host_permissions:['https://www.youtube.com/*','https://www.google.com/*',PLANNER_HOST],optional_host_permissions:['https://*/*'],action:{default_title:'Open Browser Assistant'}}
});
