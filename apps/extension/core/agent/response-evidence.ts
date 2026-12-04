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
 const scope=globalThis as typeof globalThis&{baObservedUserTurns?:WeakMap<Element,string>};
 const keys=scope.baObservedUserTurns??=new WeakMap<Element,string>();
 let userTurnKey=lastUser?keys.get(lastUser):undefined;
 if(lastUser&&!userTurnKey){userTurnKey=crypto.randomUUID();keys.set(lastUser,userTurnKey)}
 const promptMatches=!!lastUser&&normalize(lastUser.textContent??'')===normalize(expectedPrompt);
 const followingUser=turns.at(-2)===lastUser;
 const output=tail?.getAttribute('data-message-author-role')==='assistant'?tail:undefined;
 const explicit=output?.getAttribute('data-message-status')??output?.closest('article')?.getAttribute('data-message-status');
 const terminal=explicit==='complete'||explicit==='interrupted'||explicit==='cancelled'||explicit==='error'?explicit:
  output?.querySelector('[data-testid="response-error"], [data-testid="message-error"]')?'error':null;
 return {users:user.length,assistants:assistant.length,promptMatches,followingUser,userTurnKey,
  hasContent:!!output?.textContent?.trim(),terminal,
  busy:!!document.querySelector('[data-testid="stop-button"], [aria-label="Stop generating"]')};
}
