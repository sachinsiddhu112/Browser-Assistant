export const companionDraftKey=(windowId:number)=>'assistant.companion-draft.'+windowId;

export type CompanionDraft={
 text:string;
 tabId:number;
 url:string;
 documentId:string;
 expiresAt:number;
};
