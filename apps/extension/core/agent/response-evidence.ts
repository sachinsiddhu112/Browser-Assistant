// Runs in the Chrome isolated world. Only structural lifecycle evidence leaves
// the document. Unsupported renderers are not treated as successful responses.
export function captureResponseEvidence(expectedUrl:string,expectedPrompt:string){
 if(location.href!==expectedUrl)return null;
 const turns=[...document.querySelectorAll('[data-message-author-role="user"],[data-message-author-role="assistant"]')];
 const user=turns.filter(node=>node.getAttribute('data-message-author-role')==='user');
 const assistant=turns.filter(node=>node.getAttribute('data-message-author-role')==='assistant');
 const tail=turns.at(-1);
 const normalize=(text:string)=>text.replace(/\s+/g,' ').trim();
 const lastUser=user.at(-1);
 const promptMatches=!!lastUser&&normalize(lastUser.textContent??'')===normalize(expectedPrompt);
 const followingUser=turns.at(-2)===lastUser;
 // A content signature is compared only in memory by the extension and is
 // never logged, persisted or sent to either planner.
 const complete=tail?.getAttribute('data-message-status')==='complete'||!!tail?.closest('article')?.querySelector('[data-testid="copy-turn-action-button"]');
 const evidence=tail?.getAttribute('data-message-author-role')==='assistant'?(tail.textContent??'').trim().slice(0,8192):'';
 let signature=2166136261;
 for(let i=0;i<evidence.length;i++)signature=Math.imul(signature^evidence.charCodeAt(i),16777619);
 return {users:user.length,assistants:assistant.length,tailId:tail?.getAttribute('data-message-id')??null,
  signature,promptMatches,followingUser,hasContent:!!evidence,complete,
  busy:!!document.querySelector('[data-testid="stop-button"], [aria-label="Stop generating"]'),
  // Match an explicit response error renderer only, not text in the conversation.
  failed:!!document.querySelector('[data-testid="response-error"], [data-testid="message-error"]')};
}
