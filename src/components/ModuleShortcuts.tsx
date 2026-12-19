"use client";
import {useCallback,useSyncExternalStore,useEffect,useRef,useState} from "react";
import {useRouter,usePathname} from "next/navigation";
import {OPOSSUM_MODULES} from "@/lib/config/modules";

const entries=[{href:"/",label:"Core Dashboard",n:0},
 ...OPOSSUM_MODULES.filter(m=>String(m.href)!=="/").slice(0,9)
 .map((m,i)=>({href:String(m.href),label:m.name,n:i+1}))];
const shortcuts:string[]=entries.map(m=>m.href);
export function moduleKeys(href:string,name:string){
 const n=shortcuts.indexOf(href);
 return n<0?{title:name}:{title:name+" · G then "+n+" or Alt / Option + "+n,"aria-keyshortcuts":"Alt+"+n,"data-opossum-key":n};
}

function keyAction(e:KeyboardEvent){
 if(e.defaultPrevented||e.repeat||e.isComposing||e.ctrlKey||e.metaKey||e.getModifierState("AltGraph"))return "";
 if(!e.altKey)return (e.key==="?"||(e.shiftKey&&e.code==="Slash"))?"help":"";
 if(e.shiftKey)return "";
 return /^Digit[0-9]$/.test(e.code)?e.code.slice(-1):/^[0-9]$/.test(e.key)&&!e.code.startsWith("Numpad")?e.key:"";
}

export default function ModuleShortcuts({collapsed}:{collapsed:boolean;path:string|null}){
 return <button data-key-help type="button" title="Keyboard shortcuts v4" aria-label="Keyboard shortcuts" aria-haspopup="dialog"
 className="mt-4 flex items-center justify-center gap-2 rounded-lg border border-[#315477] py-2 text-sm text-[#CAE6FF] hover:bg-[#193955]"
 onClick={()=>window.dispatchEvent(new Event("opossum-key-help"))}>
 <kbd className="rounded border border-[#547494] px-1.5">?</kbd><span className={collapsed?"md:sr-only":""}>Shortcuts · v4</span></button>;
}
const subscribePlatform=()=>()=>{};
function observeHelp(update:()=>void){
 const observer=new MutationObserver(update);
 observer.observe(document.body,{childList:true,subtree:true});
 return ()=>observer.disconnect();
}
export function GlobalModuleKeys(){
 const router=useRouter(),path=usePathname();
 const enabled=!!path&&(shortcuts.some(h=>h===path||path.startsWith(h+"/"))||path==="/activity");
 const fallback=useSyncExternalStore(observeHelp,()=>!document.querySelector("[data-key-help]"),()=>false);
 const [status,report]=useState("Press G, release it, then press 1 for the first sidebar module.");
 const dialog=useRef<HTMLDialogElement>(null);
 const dirty=useRef(false);
 const mac=useSyncExternalStore(subscribePlatform,()=>/Mac|iPad|iPhone/.test(navigator.platform),()=>false);
 const navigate=useCallback((n:number)=>{
   const dest=entries.find(x=>x.n===n);
   if(!dest)return;
   if(dest.href===path&&!window.location.search){dialog.current?.close();return;}
   if(dirty.current&&!window.confirm("You edited fields on this page. Any unsaved changes may be lost. Switch modules?"))return;
   dialog.current?.close();
   router.push(dest.href);
 },[path,router]);
 useEffect(()=>{
   if(!enabled)return;
   dirty.current=false;
   function show(){dialog.current?.showModal();}
   window.addEventListener("opossum-key-help",show);
   function edited(e:Event){
     if(e.target instanceof HTMLElement&&e.target.closest('input,textarea,select,[contenteditable]'))dirty.current=true;
   }
   let until=0;
   function cancelSequence(){until=0;}
   function onKey(e:KeyboardEvent){
     const testing=!!dialog.current?.open;
     const code=e.code||e.key||"Unknown";
     const raw=[e.ctrlKey?"Ctrl":"",e.altKey?"Alt":"",e.shiftKey?"Shift":"",e.metaKey?"Meta":"",code].filter(Boolean).join(" + ");
     if(testing)report("Received "+raw);
     if(e.repeat||e.isComposing||e.defaultPrevented){until=0;return;}
     const plain=!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&!e.altKey;
     const armed=Date.now()<until;
     until=0;
     let action=keyAction(e);
     if(plain&&armed){
       if(/^(Digit|Numpad)[0-9]$/.test(code))action=code.slice(-1);
       else if(/^[0-9]$/.test(e.key))action=e.key;
     }
     const start=plain&&(code==="KeyG"||e.key==="g"||e.key==="G");
     if(!action&&!start)return;
     if(!testing){
     const blocked=Array.from(document.querySelectorAll<HTMLElement>('dialog[open],[aria-modal="true"],[role="dialog"]')).some(el=>
       !el.closest('[hidden],[aria-hidden="true"]')&&el.getClientRects().length>0&&getComputedStyle(el).visibility!=="hidden");
     if(blocked)return;
     if(e.composedPath().some(el=>el instanceof HTMLElement&&(el.isContentEditable||el.matches('input,textarea,select,[role="textbox"],[role="combobox"],[role="spinbutton"],[role="searchbox"],[role="menu"],[role="listbox"]'))))return;
     }
     if(start){
       until=Date.now()+2000;
       if(testing)report("Received G · Press a number from 0 to "+(entries.length-1));
       return;
     }
     if(testing){
       e.preventDefault();
       report(action==="help"?"Help shortcut received":"Received "+raw+" · "+(entries.find(x=>x.n===Number(action))?.label??"No module assigned"));
       return;
     }
     if(action==="help"){e.preventDefault();dialog.current?.showModal();return;}
     const n=Number(action);
     if(!entries.some(x=>x.n===n))return;
     e.preventDefault();navigate(n);
   }
   document.addEventListener("input",edited,true);
   document.addEventListener("change",edited,true);
   window.addEventListener("blur",cancelSequence);
   document.addEventListener("focusin",cancelSequence,true);
   document.addEventListener("pointerdown",cancelSequence,true);
   window.addEventListener("keydown",onKey,true);
   return ()=>{
     document.removeEventListener("input",edited,true);
     document.removeEventListener("change",edited,true);
     window.removeEventListener("blur",cancelSequence);
     document.removeEventListener("focusin",cancelSequence,true);
     document.removeEventListener("pointerdown",cancelSequence,true);
     window.removeEventListener("keydown",onKey,true);
     window.removeEventListener("opossum-key-help",show);
   };
 },[path,enabled,navigate]);
 if(!enabled)return null;
 return <>
   {fallback&&<button type="button" className="fixed bottom-3 right-3 z-40 rounded-lg bg-[#183850] p-2 text-xs text-white" onClick={()=>dialog.current?.showModal()}>Shortcuts · v4</button>}
   <dialog ref={dialog} aria-label="Keyboard shortcuts" className="fixed inset-0 m-auto max-h-[90dvh] w-[min(94vw,470px)] overflow-auto rounded-2xl border border-[#34597C] bg-[#0D2036] p-5 text-[#EFF7FF] shadow-2xl backdrop:bg-black/70">
    <header className="mb-4 flex items-center justify-between gap-2">
     <h2 className="text-xl font-semibold">Keyboard shortcuts</h2>
     <button type="button" className="rounded-lg border border-[#537799] px-3 py-2 text-sm" onClick={()=>dialog.current?.close()}>Close</button>
    </header>
    <p className="mb-3 text-sm text-[#B8D0E5]">Test keys here. Close this window to navigate with G then a number, or select a module below.</p>
    <p role="status" className="my-3 text-[#83E4C2]">{status}</p>
    {entries.map(({n,label,href})=><button key={href} type="button" onClick={()=>navigate(n)}
      className="my-1 flex w-full items-center justify-between gap-3 rounded-lg bg-[#142E49] px-3 py-2 hover:bg-[#214563]">
      <span>{label}</span><kbd className="text-sm text-[#82D2FF]">G then {n} · {mac?"Option":"Alt"} + {n}</kbd>
    </button>)}
    <p className="mt-4 text-sm text-[#BAD5EB]">Press ? for help · Esc to close</p>
   </dialog>
 </>;
}

// OPOSSUM module shortcuts v3

// OPOSSUM sidebar order v4
