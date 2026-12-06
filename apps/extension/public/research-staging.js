// Internal-only browser witness. This page does not navigate or read other tabs.
chrome.runtime.onMessage.addListener((message, sender, respond) => {
 const stage = location.href;
 if (sender.id !== chrome.runtime.id || message?.type !== 'RESEARCH_STAGE_PROBE' || message.stage !== stage) return false;
 chrome.tabs.getCurrent().then(tab => {
  if (!tab || location.href !== stage) return respond(null);
  respond({stage,tabId:tab.id,windowId:tab.windowId,active:tab.active,incognito:tab.incognito});
 }, () => respond(null));
 return true;
});
