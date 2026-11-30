import {afterEach,describe,expect,it,vi} from 'vitest';
import {assertAllowedPageUrl,paymentMarkup,paymentUrl,requireWebTab} from './page-access';
import {publicResearchUrl} from './research';

afterEach(()=>vi.unstubAllGlobals());

describe('payment preflight',()=>{
 it('detects bank and payment hosts, checkout paths, and encoded route names',()=>{
  for(const url of ['https://accounts.paypal.com/home','https://secure.hdfcbank.com/',
   'https://checkout.example.com/','https://example.com/shop/%63heckout/','https://example.com/app/netbanking']) {
   expect(paymentUrl(url)).toBe(true);
   expect(publicResearchUrl(url)).toBeNull();
  }
  expect(()=>assertAllowedPageUrl('https://example.com/checkout')).toThrow(/checkout/);
  expect(paymentUrl('https://example.com/docs/scroll')).toBe(false);
  expect(paymentUrl('https://paypal.com.example.org/')).toBe(false);
 });
 it('checks only card-field markup or known embedded processors',()=>{
  vi.stubGlobal('location',{href:'https://example.com/cart'});
  const getAttribute=vi.fn(()=> 'https://js.stripe.com/v3/embed');
  const querySelector=vi.fn(()=>null);
  vi.stubGlobal('document',{querySelector,querySelectorAll:()=>[{tagName:'IFRAME',getAttribute}]});
  expect(paymentMarkup()).toBe(true);
  expect(getAttribute).toHaveBeenCalledWith('src');
  expect(querySelector).toHaveBeenCalledOnce();
 });
});

describe('active tab diagnostics',()=>{
 it('distinguishes missing permission, missing tab, and unsupported scheme',()=>{
  expect(()=>requireWebTab(undefined,true)).toThrow(/No active Chrome tab/);
  expect(()=>requireWebTab({id:1},true)).toThrow(/hasn’t shared this tab/);
  expect(()=>requireWebTab({id:1,url:'chrome://extensions'},true)).toThrow(/needs an HTTPS website/);
  expect(()=>requireWebTab({id:1,url:'http://example.com'},true)).toThrow(/needs an HTTPS website/);
 });
 it('accepts a visible HTTPS tab without requiring a broad grant',()=>{
  expect(requireWebTab({id:1,url:'https://chatgpt.com/'},true)).toEqual({id:1,url:'https://chatgpt.com/'});
 });
});
