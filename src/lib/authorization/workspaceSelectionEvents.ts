// Notification only; never stores identities, role, tokens or financial data.
export type WorkspaceSelectionPhase="changing"|"changed";
const eventName="opossum:workspace-selection";
const storageKey="opossum:workspace-selection-signal";
function valid(v:unknown):v is WorkspaceSelectionPhase{return v==="changing"||v==="changed"}
export function notifyWorkspaceSelection(phase:WorkspaceSelectionPhase){
 if(typeof window==="undefined")return;
 window.dispatchEvent(new CustomEvent(eventName,{detail:phase}));
 try{window.localStorage.setItem(storageKey,JSON.stringify({phase,nonce:Math.random().toString(36).slice(2)}))}catch{/* Browser storage may be disabled; focus revalidation is independent. */}
}
export function subscribeWorkspaceSelection(change:(phase:WorkspaceSelectionPhase)=>void):()=>void{
 if(typeof window==="undefined")return ()=>{};
 const local=(e:Event)=>{const v=(e as CustomEvent<unknown>).detail;if(valid(v))change(v)};
 const cross=(e:StorageEvent)=>{if(e.key!==storageKey||!e.newValue)return;try{const v=JSON.parse(e.newValue) as {phase?:unknown};if(valid(v.phase))change(v.phase)}catch{/* Ignore malformed notifications. */}};
 window.addEventListener(eventName,local);window.addEventListener("storage",cross);
 return ()=>{window.removeEventListener(eventName,local);window.removeEventListener("storage",cross)};
}
