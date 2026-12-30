"use client";
import {useEffect,useRef,useState} from "react";
import {validId,parseRuntimeProjection} from "@/lib/ai/orchestration/workflows/priorityRuntimeContract";
import type {PriorityCommand,PriorityProjection} from "@/lib/ai/orchestration/workflows/priorityRuntimeContract";
import {recommendationLabels} from "@/lib/ai/orchestration/workflows/priorityBrief";
export default function WorkspacePriorityRuntimePanel(){
 const [id,setId]=useState(""),[message,setMessage]=useState(""),[busy,setBusy]=useState(false),[view,setView]=useState<PriorityProjection|null>(null);
 const request=useRef<AbortController|null>(null);
 useEffect(()=>()=>{request.current?.abort();request.current=null;},[]);
 async function submit(action:PriorityCommand["action"]){
  if(request.current)return;
  const probeId=action==="propose"&&!id?crypto.randomUUID():id.trim();
  if(!validId(probeId)){setMessage("Enter a valid proposal ID.");return;}
  setId(probeId);setBusy(true);setView(null);setMessage("");
  const c=new AbortController();request.current=c;const timer=setTimeout(()=>c.abort(),12000);
  try{
   const command={action,probeId};
   const response=await fetch("/api/ai/orchestration/workspace-priority-brief",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(command),credentials:"same-origin",cache:"no-store",redirect:"error",signal:c.signal});
   const raw=response.ok?await response.json():null;
   if(request.current!==c)return;
   const p=raw?.version===1?parseRuntimeProjection(raw.result,command):null;
   if(!p){setMessage("Runtime unavailable or authorization denied. Inspect the proposal before retrying an uncertain action.");return;}
   setView(p);
   setMessage(p.state==="proposed"?"Share this ID with a different workspace owner. Approval must occur within three minutes.":p.state==="approved"?"Approved for the controlled worker; approval expires after three minutes.":p.state==="reconciliation_required"?"Reconciliation required. Do not retry.":"State: "+p.state);
  }catch{if(request.current===c)setMessage("Outcome uncertain. Inspect the proposal; do not retry blindly.");}
  finally{clearTimeout(timer);if(request.current===c){request.current=null;setBusy(false);}}
 }
 return <section className="mt-4 space-y-3 rounded-xl border border-[#28577A] bg-[#0B2036] p-4" aria-label="Isolated priority brief runtime">
  <h3 className="font-semibold text-white">Controlled priority brief — isolated qualification</h3>
  <p className="text-sm text-[#A7C4DC]">One proposal for the authorized workspace. An independent owner must approve. Only aggregate counts reach the pinned local model. No records are changed.</p>
  <label className="block text-sm text-[#DCE6F0]">Proposal ID
   <input value={id} onChange={e=>{setId(e.target.value);setView(null);setMessage("");}} disabled={busy} maxLength={36} className="mt-1 block w-full rounded-md border border-[#28577A] bg-[#0B1827] px-3 py-2 font-mono text-sm text-white"/>
  </label>
  <div className="flex flex-wrap gap-2">{([["propose","Request brief"],["inspect","Inspect proposal"],["approve","Approve as owner"],["deny","Deny"]] as const).map(([a,label])=><button key={a} type="button" disabled={busy} onClick={()=>void submit(a)} className="rounded-lg border border-[#38BDF8]/40 px-3 py-2 text-sm text-[#70D6FF] disabled:opacity-50">{label}</button>)}</div>
  <p aria-live="polite" className="text-sm text-[#DCE6F0]">{message}</p>
  {view&&<div className="space-y-2 text-sm text-[#DCE6F0]">
   <p>UTC date: {view.evidence.asOf}. Counts cover at most 100 active projects and 100 active tasks.</p>
   <dl className="grid grid-cols-2 gap-1">{Object.entries(view.evidence.counts).map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
   <h4 className="font-semibold">{view.result?"Verified local model ranking":"Allowed review actions"}</h4>
   <ol className="list-decimal pl-5">{(view.result?.recommendations??view.evidence.recommendations).map(code=><li key={code}>{recommendationLabels[code]}</li>)}</ol>
   <p>Provider token charge: $0. Local infrastructure costs are not represented.</p>
  </div>}
 </section>;
}
