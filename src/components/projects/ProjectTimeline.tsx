"use client";
import { useEffect, useState } from "react";
import type { TimelineEvent } from "@/lib/projects/timeline";

export default function ProjectTimeline({workspaceId,projectId}:{workspaceId:string;projectId:string}) {
  const [events,setEvents]=useState<TimelineEvent[]>([]);
  const [next,setNext]=useState<string|null>(null);
  const [request,setRequest]=useState<{before:string|null}>({before:null});
  const [status,setStatus]=useState<"loading"|"ready"|"error">("loading");
  const [area,setArea]=useState("");
  useEffect(()=>{
    const ctrl=new AbortController();
    async function load(){
      const query=new URLSearchParams({workspaceId,projectId});
      if(request.before) query.set("before",request.before);
      try {
        const response=await fetch("/api/projects/timeline?"+query,{cache:"no-store",signal:ctrl.signal});
        if(!response.ok) throw Error();
        const {workspaceId:w,timeline:t}=await response.json();
        if(w!==workspaceId||t?.projectId!==projectId||!Array.isArray(t.events)) throw Error();
        if(ctrl.signal.aborted)return;
        setEvents(old=>request.before?[...old,...t.events]:t.events);
        setNext(t.next);setStatus("ready");
      } catch {
        if(!ctrl.signal.aborted){setEvents([]);setNext(null);setArea("");setStatus("error");}
      }
    }
    void load();
    return ()=>ctrl.abort();
  },[request,workspaceId,projectId]);
  function fetchPage(before:string|null){
    if(!before){setEvents([]);setArea("");setNext(null);}
    setStatus("loading");setRequest({before});
  }
  const visible=events.filter(e=>!area||area===e.area);
  const button="rounded-lg border border-[#416785] px-3 py-2 text-sm text-[#A7D8FF] hover:bg-[#1B3856] disabled:opacity-50";
  return <section className="mt-6 space-y-4" aria-label="Project activity">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-xl font-semibold">Project Activity</h2>
      <div className="flex flex-wrap gap-2">
        <select aria-label="Filter loaded activity" value={area} onChange={e=>setArea(e.target.value)} className={button+" bg-[#10263E]"}>
          <option value="">All loaded activity</option>
          {Array.from(new Set(events.map(e=>e.area))).sort().map(a=><option key={a}>{a}</option>)}
        </select>
        <button type="button" disabled={status==="loading"} className={button} onClick={()=>fetchPage(null)}>Refresh activity</button>
      </div>
    </div>
    <p role="status" className="text-sm text-[#B6C7DA]">{status==="error"?"Activity unavailable. Check workspace access and refresh.":status==="loading"?"Loading activity…":
      visible.length?visible.length+" events shown · Newest first · Local time":"No matching events loaded."}</p>
    <ol className="divide-y divide-[#294563]">
      {visible.map(e=><li key={e.id} className="flex flex-wrap items-baseline justify-between gap-2 py-4">
        <div><p className="text-xs font-semibold uppercase tracking-wide text-[#93C5FD]">{e.area}</p>
          <p className="mt-1 font-semibold">{e.title}</p>
          {e.actor&&<p className="mt-1 text-sm text-[#B6C7DA]">{e.actor}</p>}</div>
        <time className="text-sm text-[#B6C7DA]" dateTime={e.at}>{new Date(e.at).toLocaleString()}</time>
      </li>)}
    </ol>
    {next&&<button type="button" className={button} disabled={status==="loading"} onClick={()=>fetchPage(next)}>Load older activity</button>}
  </section>;
}
