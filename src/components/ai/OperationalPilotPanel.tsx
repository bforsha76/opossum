"use client";
import {useEffect,useRef,useState} from "react";
import {PILOT_ID,parsePilotProjection} from "@/lib/ai/orchestration/operational/pilotContract";
import type {PilotCommand} from "@/lib/ai/orchestration/operational/pilotContract";
export default function OperationalPilotPanel(){
  const [id,setId]=useState(""),[message,setMessage]=useState(""),[busy,setBusy]=useState(false);
  const request=useRef<AbortController|null>(null);
  useEffect(()=>()=>{request.current?.abort();request.current=null;},[]);
  async function submit(action:PilotCommand["action"]){
    if(request.current)return;
    const probeId=action==="propose"?(PILOT_ID.test(id)?id:crypto.randomUUID()):id.trim();
    if(!PILOT_ID.test(probeId)){setMessage("Enter the proposal ID from the requesting user.");return;}
    setId(probeId);setBusy(true);setMessage("");
    const c=new AbortController();request.current=c;const timer=setTimeout(()=>c.abort(),10000);
    try{
      const command={action,probeId};
      const res=await fetch("/api/ai/orchestration/operational-probe",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(command),credentials:"same-origin",cache:"no-store",redirect:"error",signal:c.signal});
      const value=res.ok?await res.json():null;
      if(request.current!==c)return;
      const p=parsePilotProjection(value?.result,command);
      if(!p)setMessage("Pilot unavailable or authorization denied. Verify the dedicated workspace and current user. Do not retry an uncertain approval.");
      else if(p.state==="proposed")setMessage("Proposal recorded. Share the ID with a different workspace owner; approval expires in three minutes.");
      else if(p.state==="approved")setMessage("Approved. Run the authorized local worker promptly; approval expires after 90 seconds.");
      else setMessage("Proposal denied. Nothing will be dispatched.");
    }catch{if(request.current===c)setMessage("Request outcome uncertain. Do not retry blindly.");}
    finally{clearTimeout(timer);if(request.current===c){request.current=null;setBusy(false);}}
  }
  return <section className="mt-5 rounded-xl border border-[#28577A] p-4" aria-label="Controlled AI pilot">
    <h3 className="font-semibold text-white">Controlled local AI pilot</h3>
    <p className="mt-1 text-sm text-[#A7C4DC]">One fixed synthetic Ollama test in the authorized pilot workspace. No business records, arbitrary prompts or hosted model calls. Requester and approver must be different users.</p>
    <label className="mt-3 block text-sm text-[#DCE6F0]">Proposal ID
      <input value={id} onChange={e=>setId(e.target.value)} disabled={busy} maxLength={36} className="mt-1 block w-full rounded-md border border-[#28577A] bg-[#0B1827] px-3 py-2 font-mono text-sm text-white" />
    </label>
    <div className="mt-3 flex flex-wrap gap-2">
      {(["propose","approve","deny"] as const).map(a=><button key={a} type="button" disabled={busy} onClick={()=>void submit(a)} className="rounded-lg border border-[#38BDF8]/40 px-3 py-2 text-sm text-[#70D6FF] disabled:opacity-50">{a==="propose"?"Request synthetic probe":a==="approve"?"Approve as owner":"Deny"}</button>)}
    </div><p aria-live="polite" className="mt-2 text-sm text-[#DCE6F0]">{message}</p>
  </section>;
}
