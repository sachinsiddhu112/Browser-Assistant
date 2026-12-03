import {readFile,writeFile,cp,rm} from 'node:fs/promises';
const source='apps/extension/.output/chrome-mv3',dest='apps/extension/.output/chrome-mv3-test';
await rm(dest,{recursive:true,force:true});await cp(source,dest,{recursive:true});
const path=dest+'/manifest.json',manifest=JSON.parse(await readFile(path,'utf8'));
manifest.host_permissions=[...(manifest.host_permissions??[]),'https://example.com/*','https://example.org/*','https://react.dev/*','https://github.com/*','https://chatgpt.com/*','https://claude.ai/*','https://mail.google.com/*','https://accounts.google.com/*','https://youtube.com/*'];
await writeFile(path,JSON.stringify(manifest,null,2));
