import {expect,type Page} from '@playwright/test';

// Exercise the actual approval UI without activating the panel fixture tab.
export async function approveSearch(panel:Page,url:string){
 const card=panel.locator('section.review').filter({has:panel.getByRole('button',{name:'Yes, continue'})});
 await expect(card.locator('p').first()).toHaveText(new RegExp(' on '+url.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'$'));
 await card.getByRole('button',{name:'Yes, continue'}).evaluate((b:HTMLButtonElement)=>b.click());
}
export async function approveLink(panel:Page,url:string){
 const card=panel.getByRole('region',{name:'Website access review'});
 await expect(card.locator('.target')).toHaveText(url);
 await card.getByRole('button',{name:'Open and continue'}).evaluate((b:HTMLButtonElement)=>b.click());
}
