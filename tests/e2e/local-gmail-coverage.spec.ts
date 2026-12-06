import {expect,test} from '@playwright/test';
import {captureApplicationEvidence,reconcilesApplicationPage} from '../../apps/extension/core/private-mail';

const install=async(page:import('@playwright/test').Page)=>{
 await page.addScriptTag({content:'globalThis.verifyMail=('+captureApplicationEvidence.toString()+')'});
};
const url='https://mail.google.com/mail/u/0/#inbox',today='2026-12-03';
const row=(id:string,subject:string,date=today,snippet='')=>
 '<tr class="zA" data-thread-id="'+id+'"><td><span class="bog">'+subject+'</span>'+
 '<span class="y2">'+snippet+'</span><span class="xW"><time datetime="'+date+'">Date</time></span></td></tr>';

test('missing rows and conflicting copies are not evidence or authority to advance Gmail',async({page})=>{
 let clicks=0;
 await page.exposeFunction('nextClick',()=>{clicks++});
 await page.route('https://mail.google.com/**',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:
  '<div class="Dj">1–8 of 21</div><main><table>'+
  row('unique-1','Application received: Example Labs')+
  row('unique-2','Application confirmation','2026-12-03','Thank you for applying to Example Labs for the developer position.')+
  row('duplicated','Application received: Wrong Corp')+
  row('duplicated','Application received: Rival Corp')+
  row('invalid-date','Thank you for applying to Invalid Labs','Feb 31, 2026')+
  row('empty-subject','')+
  '</table><button title="Older" onclick="nextClick()">Older</button></main>'}));
 await page.goto(url);
 await install(page);
 const capture=await page.evaluate(({url,today})=>(globalThis as any).verifyMail(url,today),{url,today});
 expect(capture).toMatchObject({
  companies:['Example Labs'],scanned:3,verifiedReceiptRows:2,unreadable:1,missingDate:1,
  coverage:{rendered:6,uninspected:5,duplicate:2,expected:8},hasMore:true
 });
 expect(JSON.stringify(capture)).not.toMatch(/Wrong Corp|Rival Corp|duplicated|invalid-date/);
 const fingerprint=capture!.fingerprint;
 expect(await page.evaluate(({url,today,fingerprint})=>{
  const run=(globalThis as any).verifyMail;
  return run(url,today,fingerprint);
 },{url,today,fingerprint})).toBeNull();
 expect(clicks).toBe(0);
});

test('approved open body checks explicit receipt statements without crossing excluded DOM',async({page})=>{
 const thread=url+'/threadFixture01';
 await page.route('https://mail.google.com/**',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:
  '<main><h2 class="hP">Application confirmation</h2><article data-message-id="m1"><time datetime="'+today+'">Today</time>'+
  '<div class="a3s aiL">'+
  '<p>Your job application to <strong>Example Labs (India)</strong> was successfully submitted.</p>'+
  '<p>Thank you for applying to Fabricated <a href="/profile">Private</a> Company.</p>'+
  '<blockquote class="gmail_quote"><p>Thank you for applying to Quoted Corp.</p></blockquote>'+
  '</div></article></main>'}));
 await page.goto(thread);
 await install(page);
 const capture=await page.evaluate(({thread,today})=>(globalThis as any).verifyMail(thread,today,null,true),{thread,today});
 expect(capture).toMatchObject({companies:['Example Labs (India)'],verifiedReceiptRows:1});
 expect(JSON.stringify(capture)).not.toMatch(/Fabricated|Private|Quoted Corp|threadFixture01/);
});

test('ambiguous review is captured locally and rebinds exact account, thread, and preview before an approved click',async({page})=>{
 const thread=(id:string,subject:string,date:string,snippet:string,unread=false)=>
  '<tr class="zA'+(unread?' zE':'')+'"><td><a href="#inbox/'+id+'"><span class="bog">'+subject+
  '</span></a><span class="y2">'+snippet+'</span><span class="xW"><time datetime="'+date+'">Date</time></span></td></tr>';
 await page.route('https://mail.google.com/**',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:
  '<main><table>'+
  thread('explicit001','Application received: Known Corp',today,'Thank you for applying')+
  thread('uncertain01','Receipt from portal',today,'We have received your application.',true)+
  thread('uncertain02','Application receipt via portal','9:00 AM','Thank you for your application.')+
  thread('rejection01','Application received: Invalid Co',today,'Thank you for applying, but we are not moving forward.',true)+
  thread('previous001','Application confirmation','2026-12-02','Thank you for your application.',true)+
  '</table></main><script>window.opened=[];document.querySelectorAll("a").forEach(a=>a.addEventListener("click",e=>{e.preventDefault();window.opened.push(a.hash)}))</script>'}));
 await page.goto(url);
 await install(page);
 const opts={url,today};
 const normal=await page.evaluate(({url,today})=>(globalThis as any).verifyMail(url,today),opts);
 expect(normal).toMatchObject({companies:['Known Corp'],ambiguous:2});
 expect(normal.review).toBeUndefined();
 const shortlist=await page.evaluate(({url,today})=>(globalThis as any).verifyMail(url,today,null,false,undefined,{limit:3}).review,opts);
 expect(shortlist).toMatchObject({kind:'shortlist',reviews:[
  {url:url+'/uncertain01',subject:'Receipt from portal'},{url:url+'/uncertain02',subject:'Application receipt via portal'},
 ]});
 const clicked=()=>page.evaluate(()=>(globalThis as any).opened);
 expect(await clicked()).toEqual([]);
 const select=(approved:object,inspectOnly=false,target=url)=>page.evaluate(({url,today,approved,inspectOnly})=>
  (globalThis as any).verifyMail(url,today,null,false,undefined,{limit:3,approved,inspectOnly}),{url:target,today,approved,inspectOnly});
 const approved=shortlist.reviews[0];
 expect((await select(approved,true))?.review.kind).toBe('candidate');
 expect(await select(approved,false,url.replace('/0/','/1/'))).toBeNull();
 await page.locator('tr.zE').first().locator('.y2').evaluate(el=>{el.textContent='Thank you for your application.'});
 expect(await select(approved)).toBeNull();
 expect(await clicked()).toEqual([]);
 expect((await select(shortlist.reviews[1]))?.review.kind).toBe('clicked');
 expect(await clicked()).toEqual(['#inbox/uncertain02']);
});

test('structured body confirmation requires co-located visible status and employer spans plus the independent header date',async({page})=>{
 const thread=url+'/structuredThread01';
 const box=(heading:string,body:string)=>'<section><h3>'+heading+'</h3>'+body+'</section>';
 const field=(label:string,value:string)=>'<p><strong>'+label+':</strong> '+value+'</p>';
 const solid=box('Application details','<table><tr><th>Employer</th><td>Example Systems</td></tr>'+
  '<tr><th>Application status</th><td>Successfully submitted</td></tr></table>');
 const status=field('Application status','Received');
 const employer=field('Company','Example Systems');
 let body=solid,header=today;
 await page.route('https://mail.google.com/**',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:
  '<main><h2 class="hP">Candidate portal receipt</h2><article data-message-id="message-1"><time datetime="'+header+'">Date</time>'+
  '<div class="a3s aiL">'+body+'</div></article></main>'}));
 const capture=async()=>{
  if(page.url()===thread)await page.reload();else await page.goto(thread);
  await install(page);
  return await page.evaluate(({thread,today})=>(globalThis as any).verifyMail(thread,today,null,true),{thread,today});
 };
 expect(await capture()).toMatchObject({companies:['Example Systems'],verifiedReceiptRows:1});
 body='<p>Your application was successfully submitted to <strong>Example Systems</strong> for the engineer role.</p>';
 expect(await capture()).toMatchObject({companies:['Example Systems']});
 body=box('Submission summary',employer+status);
 expect(await capture()).toMatchObject({companies:['Example Systems']});
 body=box('Application details',employer)+box('Submission status',status);
 expect(await capture()).toMatchObject({companies:[]});
 body=box('Application details',employer+field('Application status','<a href="/private">Received</a>'));
 expect(await capture()).toMatchObject({companies:[]});
 body='<blockquote class="gmail_quote">'+solid+'</blockquote>'+box('Application details',status);
 expect(await capture()).toMatchObject({companies:[]});
 body=solid+box('Submission summary',field('Company','Rival Organization')+status);
 expect(await capture()).toMatchObject({companies:[],missingEmployer:1});
 body=solid+box('Submission summary',employer+field('Status','Pending'));
 expect(await capture()).toMatchObject({companies:[],missingEmployer:1});
 body=solid;header='9:00 AM';
 expect(await capture()).toMatchObject({companies:[],missingDate:1});
});

test('Gmail range update and reordered source rows cannot settle an Older click',async({page})=>{
 await page.route('https://mail.google.com/**',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:
  '<main><span class="Dj">1-2 of 4</span><table>'+row('gmailRow01','Application received: Source Labs')+
  row('gmailRow02','Application received: Old Systems')+'</table></main>'}));
 await page.goto(url);await install(page);
 const capture=()=>page.evaluate(({url,today})=>(globalThis as any).verifyMail(url,today),{url,today});
 const before=await capture();
 await page.locator('.Dj').evaluate(node=>{node.textContent='3-4 of 4'});
 await page.locator('tbody').evaluate(node=>{if(node.firstChild)node.append(node.firstChild)});
 const stale=await capture();
 expect(stale.fingerprint).not.toBe(before.fingerprint);
 expect(stale.rowFingerprint).toBe(before.rowFingerprint);
 expect(reconcilesApplicationPage(before,stale)).toBe(false);
 await page.locator('tbody').evaluate((node,markup)=>{node.innerHTML=markup},
  row('gmailRow03','Application received: New Labs')+row('gmailRow04','Application received: Next Systems'));
 const after=await capture();
 expect(reconcilesApplicationPage(before,after)).toBe(true);
 expect(after.companies).toEqual(['New Labs','Next Systems']);
});

test('Gmail only accepts explicit relative dates from visible message timestamp evidence',async({page})=>{
 await page.clock.setFixedTime(new Date(2026,11,3,12));
 const subject=(name:string,stamp:string,snippet='')=>
  '<tr class="zA"><td><span class="bog">Application received: '+name+'</span>'+
  '<span class="y2">'+snippet+'</span><span class="xW">'+stamp+'</span></td></tr>';
 await page.route('https://mail.google.com/**',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:
  '<main><table>'+
  subject('Relative Labs','Today, 9:20 AM')+
  subject('Label Works','<span aria-label="Today at 18:45">6:45 PM</span>')+
  subject('Previous Corp','<span title="Yesterday, 9:20 AM">9:20 AM</span>')+
  subject('Conflicting Date Co','<time datetime="2026-12-02">Yesterday</time><span title="Today, 9:20 AM">Today</span>')+
  subject('Bare Clock Corp','9:30 AM')+
  subject('Spoofed Receipt','9:30 AM','<time datetime="2026-12-03">Today</time>')+
  subject('Hidden Label Corp','<span hidden title="Today">9:30 AM</span>')+
  subject('Conflicting Employer Co','Today','Thank you for applying to Different Corp.')+
  '</table></main>'}));
 await page.goto(url);await install(page);
 const capture=()=>page.evaluate(({url,today})=>(globalThis as any).verifyMail(url,today),{url,today});
 const evidence=await capture();
 expect(evidence).toMatchObject({
  companies:['Relative Labs','Label Works'],scanned:8,verifiedReceiptRows:2,
  otherDateReceipts:1,missingDate:4,missingEmployer:1,conflictingDates:1,conflictingEmployers:1
 });
 expect(JSON.stringify(evidence)).not.toMatch(/Spoofed Receipt|Different Corp|Hidden Label Corp/);
 await page.clock.setFixedTime(new Date(2026,11,4,0,1));
 expect(await capture()).toMatchObject({companies:[],otherDateReceipts:1});
});

test('already visible Gmail thread bodies bind distinct identities and their own header dates',async({page})=>{
 const thread=url+'/threadFixture392';
 const message=(id:string,header:string,body:string,attrs='')=>
  '<article data-message-id="'+id+'" '+attrs+'><time datetime="'+header+'">Date</time><div class="a3s aiL">'+body+'</div></article>';
 await page.route('https://mail.google.com/**',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:
  '<main><h2 class="hP">Receipts</h2>'+
  message('receipt-one',today,'<p>Thank you for applying to Amber Labs.</p>')+
  message('receipt-two','2026-12-02','<p>Thank you for applying to Earlier Corp.</p>')+
  message('receipt-three','9:00 AM','<p>Thank you for applying to Clock Corp.</p><time datetime="'+today+'">Dec 3</time>')+
  message('receipt-four',today,'<p>Thank you for applying to Beyond Cap Corp.</p>')+
  message('hidden-receipt',today,'<p>Thank you for applying to Hidden Corp.</p>','hidden')+
  '</main>'}));
 await page.goto(thread);await install(page);
 const capture=(mode:boolean|'visible-thread')=>page.evaluate(({thread,today,mode})=>(globalThis as any).verifyMail(thread,today,null,mode),{thread,today,mode});
 expect(await capture(true)).toBeNull();
 const evidence=await capture('visible-thread');
 expect(evidence).toMatchObject({companies:['Amber Labs'],scanned:3,visibleBodies:4,hasMore:true,otherDateReceipts:1,missingDate:1});
 expect(JSON.stringify(evidence)).not.toMatch(/Earlier Corp|Clock Corp|Hidden Corp|Beyond Cap Corp|receipt-one/);
 await page.locator('[data-message-id="receipt-four"]').evaluate(el=>el.setAttribute('data-message-id','receipt-one'));
 expect(await capture('visible-thread')).toBeNull();
});

test('duplicate-title receipt candidates must have unique visible senders and revalidate the exact local approval',async({page})=>{
 const a='duplicatedSubject001',b='duplicatedSubject002',thread=url+'/'+a;
 const message=(id:string,sender:string)=>'<tr class="zA zE"><td><span class="zF">'+sender+'</span>'+
  '<a href="#inbox/'+id+'"><span class="bog">We received your application</span></a>'+
  '<span class="y2">Thank you for your application.</span><span class="xW"><time datetime="'+today+'">Date</time></span></td></tr>';
 await page.route('https://mail.google.com/**',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:
  '<main><table>'+message(a,'Acme Hiring')+message(b,'Rival Hiring')+'</table></main>'+
  '<script>window.opened=[];document.querySelectorAll("a").forEach(a=>a.addEventListener("click",event=>{event.preventDefault();window.opened.push(a.hash)}))</script>'}));
 await page.goto(url);await install(page);
 const capture=(approved:object|null=null,inspectOnly=false)=>page.evaluate(({url,today,approved,inspectOnly})=>
  (globalThis as any).verifyMail(url,today,null,false,null,{limit:3,approved,inspectOnly}),{url,today,approved,inspectOnly});
 const result=await capture();
 expect(result.review.reviews).toMatchObject([
  {url:thread,subject:'We received your application',previewContext:{sender:'Acme Hiring',row:1},bindBodySender:true},
  {url:url+'/'+b,subject:'We received your application',previewContext:{sender:'Rival Hiring',row:2},bindBodySender:true}
 ]);
 expect(result.companies).toEqual([]);
 const aReview=result.review.reviews[0];
 expect((await capture(aReview,true))?.review.kind).toBe('candidate');
 await page.locator('tbody').evaluate(el=>{if(el.firstChild)el.append(el.firstChild)});
 expect(await capture(aReview)).toBeNull();
 await page.locator('tr').last().locator('.zF').evaluate(el=>{el.textContent='Rival Hiring'});
 expect((await capture())?.review).toBeUndefined();
 expect(await page.evaluate(()=>(globalThis as any).opened)).toEqual([]);
 await page.evaluate(({thread,today})=>{
  location.hash=new URL(thread).hash;
  document.querySelector('main')!.innerHTML='<h2 class="hP">We received your application</h2>'+
   '<article data-message-id="body"><span class="gD">Rival Hiring</span><time datetime="'+today+'">Date</time>'+
   '<div class="a3s aiL"><p>Thank you for applying to Wrong Company.</p></div></article>';
 },{thread,today});
 const read=(sender:string)=>page.evaluate(({thread,today,sender})=>
  (globalThis as any).verifyMail(thread,today,null,true,'We received your application',null,sender),{thread,today,sender});
 expect(await read('Acme Hiring')).toBeNull();
 await page.locator('.gD').evaluate(el=>{el.textContent='Acme Hiring'});
 await page.locator('.a3s p').evaluate(el=>{el.textContent='Thank you for applying to Real Company.'});
 expect(await read('Acme Hiring')).toMatchObject({companies:['Real Company']});
});

test('local Gmail receipt evidence accepts exact native definition pairs without merging unrelated or hidden fields',async({page})=>{
 const thread=url+'/definitionThread1';
 const pair=(label:string,value:string)=>'<dt>'+label+'</dt><dd>'+value+'</dd>';
 const employer=pair('Hiring organization','Example Research'),status=pair('Application status','Received');
 const box=(body:string)=>'<section><h3>Application details</h3>'+body+'</section>';
 let body=box('<dl>'+employer+status+'</dl>'),stamp=today;
 await page.route('https://mail.google.com/**',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:
  '<main><h2 class="hP">Candidate portal receipt</h2><article data-message-id="definition-receipt"><time datetime="'+stamp+'">Date</time>'+
  '<div class="a3s aiL">'+body+'</div></article></main>'}));
 const capture=async()=>{
  if(page.url()===thread)await page.reload();else await page.goto(thread);
  await install(page);
  return page.evaluate(({thread,today})=>(globalThis as any).verifyMail(thread,today,null,true),{thread,today});
 };
 expect(await capture()).toMatchObject({companies:['Example Research'],verifiedReceiptRows:1});
 body=box('<dl><div>'+pair('Company:','<p><strong>Example</strong> Research</p>')+'</div><div>'+status+'</div></dl>');
 expect(await capture()).toMatchObject({companies:['Example Research'],verifiedReceiptRows:1});
 body=box('<dl>'+employer+'</dl><dl>'+status+'</dl>');
 expect(await capture()).toMatchObject({companies:[]});
 body=box('<dl><dt>Employer</dt><dt>Recruiting platform</dt><dd>Rival Platform</dd>'+status+'</dl>');
 expect(await capture()).toMatchObject({companies:[]});
 body=box('<dl>'+employer+'<dt>Application status</dt><dd>Received <span hidden>for a different application</span></dd></dl>');
 expect(await capture()).toMatchObject({companies:[]});
 body=box('<dl>'+employer+'<dt>Application status</dt><dd style="opacity: 0">Received</dd></dl>');
 expect(await capture()).toMatchObject({companies:[]});
 body=box('<dl>'+employer+pair('Application status','<a href="/private">Received</a>')+'</dl>');
 expect(await capture()).toMatchObject({companies:[]});
 body=box('<dl>'+pair('Employer','Workday')+status+'</dl>');
 expect(await capture()).toMatchObject({companies:[]});
 body=box('<dl>'+employer+status+'</dl><dl>'+pair('Employer','Rival Platform')+status+'</dl>');
 expect(await capture()).toMatchObject({companies:[],conflictingEmployers:1});
 body=box('<dl>'+employer+status+pair('Submission status','Incomplete')+'</dl>');
 expect(await capture()).toMatchObject({companies:[],conflictingEmployers:1});
 body=box('<dl>'+employer+pair('Application status','Incomplete')+'</dl>');
 expect(await capture()).toMatchObject({companies:[],ambiguous:0,excluded:{other:1}});
 body=box('<dl>'+employer+status+'</dl>');stamp='8:35 AM';
 expect(await capture()).toMatchObject({companies:[],missingDate:1});
});


test('neutral application subjects are local review candidates, never verified receipts',async({page})=>{
 const candidate=(id:string,subject:string,date:string,snippet:string)=>
  '<tr class="zA zE"><td><a href="#inbox/'+id+'"><span class="bog">'+subject+
  '</span></a><span class="y2">'+snippet+'</span><span class="xW"><time datetime="'+date+'">Date</time></span></td></tr>';
 await page.route('https://mail.google.com/**',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:
  '<main><table>'+
  candidate('neutral0001','Your job application',today,'Please see details below.')+
  candidate('neutral0002','Application acknowledgement',today,'Details enclosed.')+
  candidate('oldneutral01','Your application','2026-12-02','Details enclosed.')+
  candidate('failed00001','Your application',today,'Your application has not been submitted.')+
  candidate('unrelated01','Your subscription',today,'Details enclosed.')+
  '</table></main><script>window.opened=[];document.querySelectorAll("a").forEach(a=>a.addEventListener("click",e=>{e.preventDefault();window.opened.push(a.hash)}))</script>'}));
 await page.goto(url);await install(page);
 const read=(progressive?:object)=>page.evaluate(({url,today,progressive})=>
  (globalThis as any).verifyMail(url,today,null,false,null,progressive),{url,today,progressive});
 expect(await read()).toMatchObject({companies:[],verifiedReceiptRows:0,ambiguous:2,missingReceipt:2,excluded:{recruiting:1,other:2}});
 const result=await read({limit:3});
 expect(result.review).toMatchObject({kind:'shortlist',reviews:[
  {url:url+'/neutral0001'},{url:url+'/neutral0002'},
 ]});
 expect(await page.evaluate(()=>(globalThis as any).opened)).toEqual([]);
 const approved=result.review.reviews[0];
 await page.locator('tr').first().locator('.y2').evaluate(node=>node.textContent='Your application has not been submitted.');
 expect(await read({limit:3,approved})).toBeNull();
 expect(await page.evaluate(()=>(globalThis as any).opened)).toEqual([]);
 expect((await read({limit:3,approved:result.review.reviews[1]}))?.review.kind).toBe('clicked');
 expect(await page.evaluate(()=>(globalThis as any).opened)).toEqual(['#inbox/neutral0002']);
});
