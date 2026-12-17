"use client";
import {useState,useRef,useEffect} from "react";
import {RouteEditor} from "./ProductionBoard";
import {cells,type Job,type Part} from "@/lib/maker/work";

const button="rounded-lg border border-[#426584] px-3 py-2 text-sm font-semibold text-[#99DBFF] hover:bg-[#234564] disabled:opacity-50";
export default function EngineeringRoutes({workspaceId,projectId,onDecision}:{workspaceId:string;projectId:string;onDecision?:(approved:boolean)=>void}){
 const trigger=useRef<HTMLButtonElement>(null);
 const launched=useRef(false);
 useEffect(()=>{if(onDecision&&!launched.current){launched.current=true;trigger.current?.click();}},[onDecision]);
 const dialog=useRef<HTMLDialogElement>(null);
 const [job,setJob]=useState<Job|null>(null);
 const [editing,setEditing]=useState<Part|null>(null);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState("");
 const [saved,setSaved]=useState(false);
 const [dirty,setDirty]=useState(false);
 const url="/api/projects/checklist?view=routing&workspaceId="+encodeURIComponent(workspaceId)+"&projectId="+encodeURIComponent(projectId);
 async function request(current?:Job){
   if(busy)return;
   setBusy(true);setError("");setSaved(false);
   if(!current){setJob(null);dialog.current?.showModal();}
   try{
     const res=await fetch(url,current?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({
       workspaceId,projectId,operation:"plan",version:current.token,routes:current.parts.map(({key,plan})=>({key,plan}))
     })}:{cache:"no-store"});
     const data=await res.json();
     if(res.ok&&data?.noAward){
       if(onDecision){dialog.current?.close();onDecision(true);return;}
       throw Error("No awarded estimate components are available.");
     }
     if(!res.ok||!data?.parts?.length)throw Error(data?.error||"Unable to load routes.");
     setJob(data);setDirty(false);
     if(current){setSaved(true);dialog.current?.close();onDecision?.(true);}
   }catch(e){setError(e instanceof Error?e.message:"Please try again.");}
   finally{setBusy(false);}
 }
 function close(){
   if(!busy&&(!dirty||window.confirm("Discard unsaved route edits?"))){setDirty(false);dialog.current?.close();onDecision?.(false);}
 }
 const ready=job?.parts.every(p=>p.plan.hours>0&&p.plan.steps.length);
 return <div>
   <button hidden={!!onDecision} ref={trigger} type="button" className={button} disabled={busy} onClick={()=>void request()}>Production routing</button>
   {saved&&<p role="status" className="mt-1 text-xs text-[#79E4BA]">Routes saved for Maker</p>}
   <dialog ref={dialog} aria-label="Production routing" onCancel={e=>{e.preventDefault();close();}}
    className="fixed inset-0 m-auto max-h-[90dvh] w-[min(850px,94vw)] overflow-auto rounded-2xl border border-[#315474] bg-[#0C2036] text-[#EAF4FF] backdrop:bg-black/70">
    <header className="sticky top-0 flex items-center justify-between gap-3 border-b border-[#315474] bg-[#102941] p-5">
      <div><h2 className="text-xl font-bold">Production routing</h2><p>{job?.name}</p></div>
      <button className={button} type="button" disabled={busy} onClick={close}>Close</button>
    </header>
    <div className="space-y-3 p-5">
      <p>Review each sequence against the drawings. Add any missing operations. Saving prepares Maker without pulling stock or releasing the project.</p>
      {busy&&!job&&<p>Loading components…</p>}
      {job&&job.parts.map(p=><section key={p.key} className="rounded-xl border border-[#355675] bg-[#142D48] p-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-bold">{p.name} · {p.plan.hours?p.plan.hours+" hr":"Hours needed"}</h3>
          <button type="button" className={button} disabled={busy} onClick={()=>setEditing(p)}>Edit operations</button>
        </div>
        <p className="text-xs text-[#B6CCDF]">{p.source} · {dirty?"Review before saving":p.revision?"Saved":"Suggested"}</p>
        {!!p.after.length&&<p className="mt-2 text-[#FFDA95]">Starts after {p.after.map(k=>job.parts.find(a=>a.key===k)?.name).join(" and ")}</p>}
        {!!p.materials.length&&<p className="my-2">{p.materials.join(" · ")}</p>}
        {cells.map((cell,i)=>{
          const names=p.plan.steps.filter(s=>s.cell===i).map(s=>s.name);
          return names.length?<div key={i} className="mt-2 flex gap-3"><strong className="w-16 shrink-0 text-[#59C7FA]">{i===1?"Mill":cell.name}</strong><span>{names.join(" → ")}</span></div>:null;
        })}
        {!p.revision&&!p.plan.steps.some(s=>s.cell>0&&s.cell<4)&&<p className="mt-2 text-[#FFDA95]">No Mill, Build or Finish work identified. Check the operations before saving.</p>}
      </section>)}
    </div>
    <footer className="sticky bottom-0 border-t border-[#315474] bg-[#102941] p-4">
      {error&&<p role="alert" className="mb-2 text-[#FFBBAB]">{error}</p>}
      {job&&!ready&&<p>Enter missing hours and operations in Edit operations.</p>}
      {job&&<button type="button" className={button} disabled={busy||!ready} onClick={()=>void request(job)}>{busy?"Saving…":onDecision?"Approve routes and complete documentation":"Save all routes"}</button>}
    </footer>
    {job&&editing&&<RouteEditor job={job} part={editing} busy={busy} error="" close={()=>setEditing(null)}
      save={async(_,part,_action,plan)=>{
        if(!plan)return;
        setJob({...job,parts:job.parts.map(p=>p.key===part.key?{...p,plan:{...plan,steps:[...plan.steps].sort((a,b)=>a.cell-b.cell)}}:p)});
        setEditing(null);setDirty(true);setError("");
      }}/>}
   </dialog>
 </div>;
}

// Engineering routing v1

// OPOSSUM Engineering handoff v2
