"use client";
import {useEffect,useRef,useState} from "react";
import WorkspacePriorityRuntimePanel from "./WorkspacePriorityRuntimePanel";
import {readPriorityBrief,localModelInput,recommendationLabels} from "@/lib/ai/orchestration/workflows/priorityBrief";
import type {PriorityBrief} from "@/lib/ai/orchestration/workflows/priorityBrief";

export default function WorkspacePriorityBriefPanel({workspaceId}:{workspaceId:string}){
  const controller=useRef<AbortController|null>(null);
  const [brief,setBrief]=useState<PriorityBrief|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  useEffect(()=>()=>controller.current?.abort(),[]);
  async function prepare(){
    controller.current?.abort();
    const current=new AbortController();controller.current=current;
    setBrief(null);setError("");setBusy(true);
    try{
      const result=await readPriorityBrief(workspaceId,new Date().toISOString().slice(0,10),current.signal);
      if(!current.signal.aborted){localModelInput(result);setBrief(result);}
    }catch{
      if(!current.signal.aborted)setError("Priority brief unavailable. Confirm your active owner/admin workspace and try again.");
    }finally{if(!current.signal.aborted)setBusy(false);}
  }
  return <section className="mt-4 space-y-3 rounded-2xl border border-[#28577A] bg-[#0B2036] p-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h3 className="text-sm font-semibold text-[#E8F2FF]">Project priority brief</h3>
        <p className="mt-1 max-w-xl text-xs leading-5 text-[#91ACC5]">Prepare a read-only overview of returned project and task records. No AI model is called and no business records are changed.</p>
      </div>
      <button type="button" onClick={()=>void prepare()} disabled={busy} className="rounded-xl border border-[#38BDF8]/40 bg-[#123D63] px-4 py-2 text-sm font-semibold text-[#E8F2FF] disabled:opacity-50">{busy?"Preparing...":"Prepare brief"}</button>
    </div>
    {error&&<p role="alert" className="text-xs text-rose-200">{error}</p>}
    {brief&&<div aria-live="polite" className="space-y-3">
      <p className="text-xs text-[#91ACC5]">UTC date: {brief.asOf}. Counts cover returned records only; categories can overlap.</p>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {([["Projects",brief.counts.projects],["Outstanding",brief.counts.outstanding],["Blocked",brief.counts.blocked],["Overdue",brief.counts.overdue],["Urgent",brief.counts.urgent],["High priority",brief.counts.high],["Next 7 days",brief.counts.upcoming],["No due date",brief.counts.missingDue]] as const).map(([label,value])=><div key={label} className="rounded-lg border border-[#28577A] bg-[#08182B] p-3"><dt className="text-xs text-[#91ACC5]">{label}</dt><dd className="mt-1 text-lg font-semibold text-[#E8F2FF]">{value}</dd></div>)}
      </dl>
      <h4 className="text-xs font-semibold text-[#E8F2FF]">Suggested review actions</h4>
      <ul className="list-disc space-y-1 pl-5 text-xs leading-5 text-[#DCEAF5]">{brief.recommendations.map(code=><li key={code}>{recommendationLabels[code]}</li>)}</ul>
      <p className="text-xs text-[#91ACC5]">Local-model input prepared from aggregate counts only. AI execution and business actions remain disabled.</p>
    </div>}
    {process.env.NEXT_PUBLIC_OPOSSUM_AI_PRIORITY_RUNTIME_UI==="1"&&<WorkspacePriorityRuntimePanel key={workspaceId} />}
  </section>;
}
