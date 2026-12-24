import {readFile,writeFile,cp,rm} from 'node:fs/promises';
const source='apps/extension/.output/chrome-mv3';
const base='apps/extension/.output/chrome-mv3';
for(const [dest,extraHosts] of [
 [base+'-test',['https://example.com/*','https://example.org/*','https://react.dev/*','https://github.com/*','https://chatgpt.com/*','https://claude.ai/*','https://mail.google.com/*','https://accounts.google.com/*','https://youtube.com/*','https://x.com/*']],
 [base+'-signed-in-test',[]],
]){
 await rm(dest,{recursive:true,force:true});
 await cp(source,dest,{recursive:true});
 const path=dest+'/manifest.json',manifest=JSON.parse(await readFile(path,'utf8'));
 manifest.host_permissions=[...(manifest.host_permissions??[]),...extraHosts];
 await writeFile(path,JSON.stringify(manifest,null,2));
 const htmlPath=dest+'/sidepanel.html';
 const html=await readFile(htmlPath,'utf8');
 const script=html.match(/<script\b[^>]*type="module"[^>]*src="([^"]+)"[^>]*><\/script>/);
 if(!script)throw new Error('Could not locate the production side panel entry point');
 await writeFile(htmlPath,html.replace(script[0],'<script type="module" src="/signed-in-fixture.js"></script>'));
 await writeFile(dest+'/signed-in-fixture.js',`
  const nativeFetch=globalThis.fetch.bind(globalThis);
  const usageURL='https://browser-assistant-api-production.up.railway.app/accounts/usage';
  let delegate=nativeFetch;
  Object.defineProperty(globalThis,'fetch',{
   configurable:true,
   get:()=>{
    const current=delegate;
    return (url,...args)=>url===usageURL?
     Promise.resolve(Response.json({remaining:100,resetsAt:'2030-01-01T00:00:00Z'})):
     current(url,...args);
   },
   set:next=>{delegate=next},
  });
  await chrome.storage.session.set({'assistant.account.session':'a'.repeat(43)});
  await import(${JSON.stringify(script[1])});
 `);
}
