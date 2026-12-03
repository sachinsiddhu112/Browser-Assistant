/** Deployment revision comes only from the hosting platform, never a request. */
export function browserAssistantHealth(platformRevision?:string){
 return {status:'ok',service:'browser-assistant',
  ...(platformRevision&&/^[0-9a-f]{40}$/.test(platformRevision)?{revision:platformRevision}:{})};
}
