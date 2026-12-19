"use client";

import Link from "next/link";
import MakerProjectViews from "./MakerProjectViews";
import {OperationsOverview} from "@/components/OperationsOverview";
import ProjectMaterials from "./ProjectMaterials";
import {useEffect,useRef,useState} from "react";
import {cells,earned,waiting,finished,type Job,type Part,type Plan,type Step} from "@/lib/maker/work";

const endpoint="/api/projects/checklist?view=maker";
const control="rounded-lg border border-[#87504D] bg-[#382327] px-3 py-2 text-xs font-semibold text-[#F2AAA0] hover:border-[#E47B72] disabled:opacity-50";
const field="rounded-lg border border-[#505470] bg-[#101D2E] p-2 text-sm text-white";
type Selection={job:Job;part:Part};
type Save=(job:Job,part:Part,action:"complete"|"plan"|"undo",plan?:Plan)=>Promise<void>;

function PullDialog({job,part,workspaceId,busy,error,check,close}:Selection&{workspaceId:string;busy:boolean;error:string;check:()=>void;close:()=>void}){
  const ref=useRef<HTMLDialogElement>(null);
  const [posted,setPosted]=useState(false);
  useEffect(()=>{const el=ref.current;el?.showModal();return ()=>el?.close();},[]);
  return <dialog ref={ref} onCancel={e=>{e.preventDefault();if(!busy)close();}} aria-label="Pull materials for production"
    className="fixed inset-0 m-auto max-h-[90vh] w-[94vw] max-w-5xl overflow-auto rounded-xl border border-[#416D91] bg-[#071525] p-5 text-[#EAF2FF] backdrop:bg-black/70">
    <div className="flex items-center justify-between gap-3">
      <h2 className="text-xl font-semibold">Pull materials · {part.name}</h2>
      <button className={control} disabled={busy} onClick={close}>Close</button>
    </div>
    <p className="my-3">{job.name} · {job.ref}</p>
    <p className="mb-3 text-sm text-[#B6CCDF]">All project reservations are shown. Confirm only stock actually taken. Shared items require the full project quantity before this step closes.</p>
    {part.materials.map((name,i)=><p key={i} className="text-sm">{name}</p>)}
    <div className="sticky top-0 z-10 my-3 rounded-lg bg-[#10263E] p-3" role="status">
      {posted&&<p>Inventory pull saved. Do not enter the same withdrawal again.</p>}
      {busy?<p>Checking recorded quantities...</p>:<>
       {error&&<p className="mb-2 text-[#FFD792]">{error}</p>}
       <button className={control} onClick={check}>Verify recorded pulls and complete</button>
      </>}
    </div>
    <fieldset disabled={busy} className="min-w-0">
      <ProjectMaterials workspaceId={workspaceId} projectId={job.id} canManage={true} pullOnly onMakerPull={()=>{setPosted(true);check();}}/>
    </fieldset>
  </dialog>;
}

export function RouteEditor({job,part,busy,save,close,error}:Selection&{busy:boolean;save:Save;close:()=>void;error:string}){
  const dialog=useRef<HTMLDialogElement>(null);
  const [steps,setSteps]=useState<Step[]>(part.plan.steps);
  const [hours,setHours]=useState(String(part.plan.hours||""));
  useEffect(()=>{const el=dialog.current;el?.showModal();return ()=>el?.close();},[]);
  return <dialog ref={dialog} aria-label="Component operations" onCancel={e=>{e.preventDefault();if(!busy)close();}}
    className="fixed inset-0 m-auto max-h-[90dvh] w-[min(760px,94vw)] overflow-y-auto rounded-2xl border border-[#65465F] bg-[#102238] text-[#EAF3FF] backdrop:bg-black/70">
    <form onSubmit={e=>{e.preventDefault();void save(job,part,"plan",{hours:Number(hours),steps});}}>
      <header className="sticky top-0 flex items-center justify-between gap-3 border-b border-[#87504D] bg-[#19263C] p-5">
        <div><p className="text-xs text-[#F2AAA0]">{job.ref} · {part.source}</p><h2 className="text-xl font-semibold">{part.name}</h2></div>
        <button type="button" className={control} disabled={busy} onClick={close}>Close</button>
      </header>
      <fieldset disabled={busy} className="space-y-4 p-5">
        {part.quoted!==null?<p>Estimated labor · {part.quoted} hr</p>:<label className="block">Planned hours for this component
          <input className={field+" ml-2 w-32"} type="number" required min="0.0001" max="1000000" step="0.0001" value={hours} onChange={e=>setHours(e.target.value)}/></label>}
        <p className="text-sm text-[#B6CCDF]">Check the operations that apply. Empty cells are skipped. Custom operations run after the listed tasks in their cell.</p>
        {cells.map((cell,i)=>{
          const choices=[...cell.tasks,...steps.filter(s=>s.cell===i&&!cell.tasks.includes(s.name)).map(s=>s.name)];
          return <section key={cell.name} className="rounded-xl border border-[#35506A] p-3">
            <h3 className="mb-2 font-semibold text-[#E47B72]">{cell.name}</h3>
            <div className="flex flex-wrap gap-x-5 gap-y-2">{choices.map(name=><label key={name} className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="accent-[#E47B72]" checked={steps.some(s=>s.cell===i&&s.name===name)}
              onChange={e=>setSteps(e.target.checked?[...steps,{cell:i,name}]:steps.filter(s=>s.cell!==i||s.name!==name))}/>{name}</label>)}</div>
            <button type="button" className="mt-3 text-xs text-[#A8D5FF] underline" onClick={()=>{
              const name=window.prompt("Add operation in "+cell.name)?.trim();
              if(name&&name.length>100){window.alert("Use 100 characters or fewer.");return;}
              if(name&&!choices.some(v=>v.toLowerCase()===name.toLowerCase()))setSteps([...steps,{cell:i,name}]);
            }}>+ Custom operation</button>
          </section>;
        })}
        <p className="text-xs text-[#B6CCDF]">Use Material pulls to issue stock. Checking an operation only records work.</p>
      </fieldset>
      <footer className="sticky bottom-0 border-t border-[#87504D] bg-[#19263C] p-4">
        {error&&<p role="alert" className="mb-2 text-[#FFBDAD]">{error}</p>}
        <button className="rounded-lg bg-[#E47B72] px-5 py-2 font-semibold text-[#071525] disabled:opacity-50" disabled={busy||!steps.length}>Confirm {steps.length} operations</button>
      </footer>
    </form>
  </dialog>;
}

function productionSummary(jobs:Job[]){
 const labels=["Prep","Mill","Build","Finish","Deliver"];
 const groups=["All projects","In production","Needs setup","Waiting","Complete"];
 const active=(j:Job,p:Part)=>!!p.revision&&!finished(p)&&!waiting(j.parts,p).length&&j.percent!==null;
 function includesJob(j:Job,g:string){
   if(g===groups[0])return true;
   if(g===groups[1])return j.parts.some(p=>active(j,p));
   if(g===groups[2])return j.parts.some(p=>!p.revision||!p.plan.hours);
   if(g===groups[3])return j.parts.some(p=>!finished(p)&&waiting(j.parts,p).length>0);
   if(g===groups[4])return j.parts.length>0&&j.parts.every(finished);
   return j.parts.some(p=>active(j,p)&&p.plan.steps[p.completed]?.cell===labels.indexOf(g));
 }
 const open=jobs.flatMap(j=>j.parts.filter(p=>!finished(p)));
 const hours=open.reduce((v,p)=>v+p.plan.hours,0);
 return {includesJob,summary:hours.toLocaleString("en-US",{maximumFractionDigits:2})+" planned hr on unfinished components"+(open.some(p=>!p.plan.hours)?" · missing hours":""),
 metrics:groups.map(label=>({label,count:jobs.filter(j=>includesJob(j,label)).length})),
 stations:labels.map((label,i)=>({label,count:jobs.reduce((v,j)=>v+j.parts.filter(p=>active(j,p)&&p.plan.steps[p.completed]?.cell===i).length,0)}))};
}
import ChangeQueue from "@/components/ChangeQueue";
export default function ProductionBoard({workspaceId,edit,selected}:{workspaceId:string;edit:boolean;selected?:string}){
  return <WorkspaceProduction key={workspaceId} {...{workspaceId,edit,selected}}/>;
}
function WorkspaceProduction({workspaceId,edit,selected}:{workspaceId:string;edit:boolean;selected?:string}){
  const [jobs,setJobs]=useState<Job[]>([]);
  const viewKey="opossum.maker.view."+workspaceId;
  const [matrix,setMatrix]=useState(false);
  useEffect(()=>{
    const frame=requestAnimationFrame(()=>{
      try{setMatrix(localStorage.getItem(viewKey)==="matrix")}catch{/* Session only */}
    });
    return ()=>cancelAnimationFrame(frame);
  },[viewKey]);
  function switchView(next:boolean){
    setMatrix(next);
    try{localStorage.setItem(viewKey,next?"matrix":"kanban")}catch{/* Session only */}
  }
  const [busy,setBusy]=useState(true);
  const [error,setError]=useState("");
  const [filter,setFilter]=useState(selected??"");
  const [version,setVersion]=useState(0);
  const [pull,setPull]=useState<Selection|null>(null);
  const [editing,setEditing]=useState<Selection|null>(null);
  const [notice,setNotice]=useState("");
  useEffect(()=>{
    const controller=new AbortController();
    fetch(endpoint+"&workspaceId="+encodeURIComponent(workspaceId),{signal:controller.signal,cache:"no-store"})
      .then(async r=>{
        const data=await r.json();
        if(!r.ok||!Array.isArray(data))throw Error(data.error??"Cannot load production.");
        if(!controller.signal.aborted)setJobs(data);
      }).catch(e=>{if(!controller.signal.aborted)setError(e.message);})
      .finally(()=>{if(!controller.signal.aborted)setBusy(false);});
    return ()=>controller.abort();
  },[workspaceId,version]);
  const save:Save=async(job,part,operation,plan)=>{
    if(busy)return;
    if(operation==="undo"&&!window.confirm("Reopen "+part.plan.steps[part.completed-1].name+" on "+part.name+"?"+(part.plan.steps[part.completed-1].name==="Pull materials"?" This only reopens the task. Use Return to Inventory for physical returns.":"")))return;
    setBusy(true);setError("");setNotice("");
    try{
      const response=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({workspaceId,projectId:job.id,component:part.key,version:job.token,operation,plan})});
      const next=await response.json();
      if(!response.ok||next.id!==job.id)throw Error(next.error??"Refresh Maker and try again.");
      setJobs(old=>old.map(j=>j.id===job.id?next:j));setEditing(null);setPull(null);
      setNotice(part.name+" · "+(operation==="plan"?"Operations saved":operation==="undo"?"Operation reopened":"Operation complete")+" · Project "+next.overall+"%");
    }catch(e){setError(e instanceof Error?e.message:"Refresh and try again.");}finally{setBusy(false);}
  };
  const [floorGroup,setFloorGroup]=useState("All projects");
  const floor=productionSummary(jobs);
  const visible=jobs.filter(j=>(!filter||j.id===filter)&&floor.includesJob(j,floorGroup));
  const render=({job,part}:Selection,station:number)=>{
    const pending=waiting(job.parts,part);
    const step=part.plan.steps[part.completed];
    const total=job.parts.reduce((n,p)=>n+p.plan.hours,0);
    const percent=finished(part)?100:Math.min(99.9,Number((earned(part)*100).toFixed(1)));
    return <article key={job.id+part.key} className="space-y-3 rounded-xl border border-[#87504D] bg-[#10263E] p-3 text-sm shadow-lg">
      <Link href={"/projects/"+job.id} className="block break-words text-xs text-[#F2AAA0] hover:underline">{job.ref} · {job.name}</Link>
      <div><h4 className="break-words text-base font-semibold">{part.name}</h4><p className="text-xs text-[#B3C9DF]">{part.source}</p></div>
      <p className="text-xs text-[#C9DAEA]">{part.plan.hours||"Pending"} hr{job.percent!==null?" · "+Number((100*part.plan.hours/total).toFixed(2))+"% of production":""}</p>
      <div><div className="flex justify-between text-xs"><span>Component {percent}%</span><strong className="text-[#81E4BF]">Job {job.overall}%</strong></div>
        <div className="mt-2 h-1.5 rounded bg-[#0B1626]"><div className="h-full rounded bg-[#E47B72]" style={{width:percent+"%"}}/></div></div>
      {pending.length>0&&<p className="rounded-lg bg-[#3B3040] p-2 text-xs text-[#FFD792]">Waiting for {pending.map(key=>job.parts.find(p=>p.key===key)?.name).join(", ")}</p>}
      {job.percent===null&&<p className="text-xs text-[#FFD792]">Enter missing hours on {job.parts.filter(p=>!p.plan.hours).map(p=>p.name).join(", ")}.</p>}
      {edit&&!part.completed&&<button className={control} disabled={busy} onClick={()=>{setError("");setEditing({job,part});}}>{part.revision?"Edit operations":"Review suggested operations"}</button>}
      {!part.revision&&!edit&&<p>Awaiting setup</p>}
      {!part.revision&&station>=0&&<p className="text-xs text-[#B6CCDF]">Suggested operations · {part.plan.steps.filter(s=>s.cell===station).map(s=>s.name).join(", ")}</p>}
      {!!part.revision&&<div className="space-y-2">
        {part.plan.steps.map((s,i)=>s.cell===(station<0?step?.cell:station)&&<label key={i} className="flex items-start gap-2">
          <input type="checkbox" className="mt-1 accent-[#E47B72]" checked={i<part.completed}
            disabled={!edit||busy||!!pending.length||job.percent===null||i!==part.completed}
            onChange={()=>{if(s.name==="Pull materials"){setError("");setNotice("");setPull({job,part});}else void save(job,part,"complete");}}/>{s.name}</label>)}
        <details><summary className="cursor-pointer text-xs text-[#BFDAEF]">{part.completed} of {part.plan.steps.length} operations</summary>
          {part.plan.steps.map((s,i)=><p key={i} className="mt-1 text-xs">{i<part.completed?"✓ ":""}{cells[s.cell].name} · {s.name}</p>)}
        </details>
      </div>}
      {!!part.materials.length&&<details><summary className="cursor-pointer text-xs text-[#BFDAEF]">Quoted materials</summary>
        {part.materials.map((name,i)=><p key={i} className="mt-1 text-xs">{name}</p>)}</details>}
      <Link href={"/maker/material-pulls?projectId="+job.id} className="block text-xs text-[#F2AAA0] underline">Material pulls</Link>
      {edit&&part.completed>0&&(station<0||part.plan.steps[part.completed-1]?.cell===station)&&<button className="text-xs text-[#C9D8F1] underline" disabled={busy} onClick={()=>void save(job,part,"undo")}>Undo last operation</button>}
    </article>;
  };
  return <section className="my-6 space-y-4 text-[#EAF2FF]">
    {(jobs.length>0||(!busy&&!error))&&<OperationsOverview maker metrics={floor.metrics} stations={floor.stations}
       selected={filter?"":floorGroup} summary={floor.summary} choose={group=>{setFilter("");setFloorGroup(group)}}/>}

{edit&&<ChangeQueue key={"maker-queue:"+workspaceId} workspaceId={workspaceId} team="maker" show={id=>{setFilter(id);setFloorGroup("All projects");}}/>}
<header className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-xl font-semibold text-[#E47B72]">Production floor</h2>
      <div role="group" aria-label="Production view" className="inline-flex gap-1 rounded-xl border border-[#354C62] bg-[#0E2033] p-1">
       {["Kanban","Matrix"].map((name,i)=><button key={name} type="button" aria-pressed={matrix===(i===1)}
        className="flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold text-[#C6D7EA] hover:bg-[#203B55] aria-pressed:bg-[#E47B72] aria-pressed:text-[#071525]" onClick={()=>switchView(i===1)}>
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">{i?<path stroke="currentColor" fill="none" strokeWidth="1.5" d="M1 2H15V14H1Z M1 6H15 M1 10H15 M6 2V14"/>:<path fill="currentColor" d="M1 2H5V14H1Z M6 2H10V9H6Z M11 2H15V12H11Z"/>}</svg>{name}</button>)}
      </div>
      <select className={field+" max-w-full"} aria-label="Filter jobs" value={filter} onChange={e=>{setFloorGroup("All projects");setFilter(e.target.value)}}>
        <option value="">All released projects</option>
        {filter&&!jobs.some(j=>j.id===filter)&&<option value={filter}>Selected project</option>}
        {jobs.map(j=><option key={j.id} value={j.id}>{j.ref} · {j.name}</option>)}
      </select>
      <button className={control} disabled={busy} onClick={()=>{setBusy(true);setError("");setNotice("");setVersion(v=>v+1);}}>{busy?"Updating…":"Refresh board"}</button>
    </header>
    {notice&&<p role="status" className="text-sm text-[#81E4BF]">{notice}</p>}
    {error&&<p role="alert" className="text-[#FFB5AB]">{error}</p>}
    {!busy&&!error&&!visible.length&&<p>No released projects in this view.</p>}
    {edit&&<div className="flex flex-wrap gap-4 text-sm text-[#A5D4FF] underline">
       <Link href="/knowledge/production-closeouts">Production closeout history</Link>
       {visible.filter(j=>j.percent===100).map(j=><Link key={j.id} href={"/maker/production-closeout?projectId="+j.id}>Close out {j.name}</Link>)}
     </div>}
     <MakerProjectViews canClose={edit} key={workspaceId} jobs={visible} matrix={matrix} busy={busy} renderPart={render} error={error} notice={notice}/>
    {pull&&<PullDialog {...pull} workspaceId={workspaceId} busy={busy} error={error} check={()=>void save(pull.job,pull.part,"complete")} close={()=>{setPull(null);setError("");}}/>}
    {editing&&<RouteEditor {...editing} busy={busy} save={save} error={error} close={()=>{setEditing(null);setError("");}}/>}
  </section>;
}

// Maker inventory check v1

// Engineering routing v1

// OPOSSUM Engineering handoff v2

// OPOSSUM Operations dashboards v1

// OPOSSUM production closeout 066

// OPOSSUM change handoff 069

// OPOSSUM distinct Maker queue key
