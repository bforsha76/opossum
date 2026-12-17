"use client";

import Link from "next/link";
import {useState,useEffect,useRef,type ReactNode} from "react";
import {cells,waiting,finished,type Job,type Part} from "@/lib/maker/work";

type Picked={id:string;cell:number};
type Props={canClose:boolean;jobs:Job[];matrix:boolean;busy:boolean;error:string;notice:string;
  renderPart:(pair:{job:Job;part:Part},cell:number)=>ReactNode};
const title=(i:number)=>i===1?"Mill":cells[i].name;
const colors={
  current:"text-[#F5A399] bg-[#362732] border-[#87504D]",
  done:"text-[#81E4BF] bg-[#103832] border-[#225649]",
  waiting:"text-[#FFD792] bg-[#342E24] border-[#655238]",
  pending:"text-[#B6CCDF] bg-[#11253A] border-[#354C62]",
  skip:"text-[#91A8BD] bg-transparent border-transparent"
};
function active(j:Job,p:Part){return !finished(p)&&waiting(j.parts,p).length===0}
function lane(j:Job){
  const open=j.parts.filter(p=>active(j,p));
  if(!open.length)return j.parts.length&&j.parts.every(finished)?cells.length:-1;
  return Math.min(...open.map(p=>p.plan.steps[p.completed].cell));
}
function state(j:Job,i:number):[keyof typeof colors,string]{
  const parts=j.parts.filter(p=>p.plan.steps.some(s=>s.cell===i));
  if(!parts.length)return ["skip","Skipped"];
  const done=parts.filter(p=>!p.plan.steps.slice(p.completed).some(s=>s.cell===i)).length;
  if(done===parts.length)return ["done","Complete"];
  const now=parts.filter(p=>p.plan.steps[p.completed]?.cell===i);
  const available=now.filter(p=>active(j,p));
  if(available.length)return ["current",available.every(p=>!p.revision)?"Setup":"Current"];
  if(now.length)return ["waiting","Waiting"];
  return done?["waiting",done+"/"+parts.length+" done"]:["pending","Pending"];
}
function summary(j:Job){
  const total=j.parts.reduce((a,p)=>a+p.plan.hours,0);
  return j.parts.some(p=>!p.plan.hours)?"Hours pending":Number(total.toFixed(2))+" hr";
}
function partLabel(j:Job,p:Part){
  if(finished(p))return "Done";
  if(!active(j,p))return "Waiting";
  return p.revision?title(p.plan.steps[p.completed].cell):"Setup";
}
function Meter({job}:{job:Job}){
  return <div><div className="flex justify-between text-xs text-[#BCD1E4]"><span>Project</span><strong className="text-[#81E4BF]">{job.overall}%</strong></div>
    <div className="mt-2 h-1.5 rounded bg-[#071627]"><div className="h-full rounded bg-[#E47B72]" style={{width:job.overall+"%"}}/></div></div>;
}
const drawings={"table":"M92,15L186,39.44L148,54.26L54,29.82L92,15 M54,29.82L54,33.82L148,58.26L186,43.44L186,39.44 M148,54.26L148,58.26 M99,22.77L103,23.81L100,24.98L96,23.94L99,22.77 M96,23.94L96,59.94L100,60.98L103,59.81L103,23.81 M100,24.98L100,60.98 M70,34.08L74,35.12L71,36.29L67,35.25L70,34.08 M67,35.25L67,71.25L71,72.29L74,71.12L74,35.12 M71,36.29L71,72.29 M99,55.77L103,56.81L71,69.29L67,68.25L99,55.77 M67,68.25L67,71.25L71,72.29L103,59.81L103,56.81 M71,69.29L71,72.29 M169,40.97L173,42.01L170,43.18L166,42.14L169,40.97 M166,42.14L166,78.14L170,79.18L173,78.01L173,42.01 M170,43.18L170,79.18 M140,52.28L144,53.32L141,54.49L137,53.45L140,52.28 M137,53.45L137,89.45L141,90.49L144,89.32L144,53.32 M141,54.49L141,90.49 M169,73.97L173,75.01L141,87.49L137,86.45L169,73.97 M137,86.45L137,89.45L141,90.49L173,78.01L173,75.01 M141,87.49L141,90.49 M84,18.12L178,42.56 M75,21.63L169,46.07 M66,25.14L160,49.58 M57,28.65L151,53.09","shelf":"M92,15L156,31.64L134,40.22L70,23.58L92,15 M70,23.58L70,25.58L134,42.22L156,33.64L156,31.64 M134,40.22L134,42.22 M92,32L156,48.64L134,57.22L70,40.58L92,32 M70,40.58L70,42.58L134,59.22L156,50.64L156,48.64 M134,57.22L134,59.22 M92,49L156,65.64L134,74.22L70,57.58L92,49 M70,57.58L70,59.58L134,76.22L156,67.64L156,65.64 M134,74.22L134,76.22 M92,66L156,82.64L134,91.22L70,74.58L92,66 M70,74.58L70,76.58L134,93.22L156,84.64L156,82.64 M134,91.22L134,93.22 M92,15L92,70 M70,23.58L70,78.58 M156,31.64L156,86.64 M134,40.22L134,95.22","cabinet":"M92,15L186,39.44L148,54.26L54,29.82L92,15 M54,29.82L54,61.82L148,86.26L186,71.44L186,39.44 M148,54.26L148,86.26 M94,49.47L96,49.99L94,50.77L92,50.25L94,49.47 M92,50.25L92,58.25L94,58.77L96,57.99L96,49.99 M94,50.77L94,58.77 M64,61.17L66,61.69L64,62.47L62,61.95L64,61.17 M62,61.95L62,69.95L64,70.47L66,69.69L66,61.69 M64,62.47L64,70.47 M178,71.31L180,71.83L178,72.61L176,72.09L178,71.31 M176,72.09L176,80.09L178,80.61L180,79.83L180,71.83 M178,72.61L178,80.61 M148,83.01L150,83.53L148,84.31L146,83.79L148,83.01 M146,83.79L146,91.79L148,92.31L150,91.53L150,83.53 M148,84.31L148,92.31 M85,37.88L85,69.88 M116,45.94L116,77.94 M65,38.68L74,41.02 M96,46.74L105,49.08 M127,54.8L136,57.14","bench":"M92,15L186,39.44L162,48.8L68,24.36L92,15 M68,24.36L68,28.36L162,52.8L186,43.44L186,39.44 M162,48.8L162,52.8 M99,22.77L103,23.81L100,24.98L96,23.94L99,22.77 M96,23.94L96,46.94L100,47.98L103,46.81L103,23.81 M100,24.98L100,47.98 M84,28.62L88,29.66L85,30.83L81,29.79L84,28.62 M81,29.79L81,52.79L85,53.83L88,52.66L88,29.66 M85,30.83L85,53.83 M99,42.77L103,43.81L85,50.83L81,49.79L99,42.77 M81,49.79L81,52.79L85,53.83L103,46.81L103,43.81 M85,50.83L85,53.83 M169,40.97L173,42.01L170,43.18L166,42.14L169,40.97 M166,42.14L166,65.14L170,66.18L173,65.01L173,42.01 M170,43.18L170,66.18 M154,46.82L158,47.86L155,49.03L151,47.99L154,46.82 M151,47.99L151,70.99L155,72.03L158,70.86L158,47.86 M155,49.03L155,72.03 M169,60.97L173,62.01L155,69.03L151,67.99L169,60.97 M151,67.99L151,70.99L155,72.03L173,65.01L173,62.01 M155,69.03L155,72.03 M84,18.12L178,42.56 M75,21.63L169,46.07"};
function Sketch({name}:{name:string}){
  const d=/bench/i.test(name)?drawings.bench:/table|desk/i.test(name)?drawings.table:/cabinet|console|credenza/i.test(name)?drawings.cabinet:/shel/i.test(name)?drawings.shelf:"M82 33L120 16L158 33L120 50Z M82 33V69L120 86L158 69V33 M120 50V86 M82 51L120 68L158 51";
  return <svg aria-hidden="true" viewBox="0 0 240 104" className="h-20 w-full border-b border-[#284663] bg-[#102337]" style={{backgroundImage:"linear-gradient(#88aaca0a 1px, transparent 1px),linear-gradient(90deg,#88aaca0a 1px, transparent 1px)",backgroundSize:"16px 16px"}}>
    <path d={d} fill="none" stroke="#A1C6DD" strokeWidth="1.3" strokeLinejoin="round"/></svg>;
}
function ProjectDrawer({canClose,job,cell,close,all,renderPart,busy,error,notice}:Pick<Props,"canClose"|"renderPart"|"busy"|"error"|"notice">&{job:Job;cell:number;close:()=>void;all:()=>void}){
 const ref=useRef<HTMLDialogElement>(null);
 useEffect(()=>{const el=ref.current;el?.showModal();return ()=>el?.close()},[]);
 const list=job.parts.filter(p=>cell<0||p.plan.steps.some(s=>s.cell===cell));
 return <dialog ref={ref} aria-label={job.name+" operations"} onCancel={e=>{e.preventDefault();close()}}
   className="fixed inset-y-0 left-auto right-0 m-0 h-dvh max-h-none w-full max-w-xl overflow-auto border-l border-[#395D7C] bg-[#0B192A] text-[#EAF2FF] shadow-xl backdrop:bg-black/60">
   <div className="sticky top-0 z-10 space-y-3 border-b border-[#395D7C] bg-[#0B192A] p-4">
    <div className="flex items-center justify-between gap-3"><Link href={"/projects/"+job.id} className="break-all text-xs text-[#F2AAA0] underline">{job.ref}</Link>
     <button type="button" onClick={close} className="rounded-lg border border-[#87504D] px-3 py-2 text-[#F2AAA0]">Close ×</button></div>
    <h3 className="break-words text-lg font-semibold">{job.name}</h3><Meter job={job}/>
    {canClose&&job.percent===100&&<Link className="my-3 inline-block rounded-lg bg-[#EA8C81] px-4 py-2 font-semibold text-[#09182B]" href={"/maker/production-closeout?projectId="+job.id}>Review production closeout</Link>}
    <div className="flex flex-wrap justify-between gap-2 text-sm"><span>{cell<0?"All stations":title(cell)} · {summary(job)}</span>
     {cell>=0&&<button type="button" className="text-[#A8D5FF] underline" onClick={all}>All stations</button>}</div>
    {busy&&<p role="status">Updating…</p>}
    {error&&<p role="alert" className="text-sm text-[#FFB5AB]">{error}</p>}
    {notice&&<p role="status" className="text-sm text-[#81E4BF]">{notice}</p>}
   </div>
   <div className="space-y-4 p-4">
    {!list.length&&<p>No operations scheduled for this station.</p>}
    {list.map(p=><section key={p.key}>
     <div className="mb-2 text-xs font-semibold text-[#F2AAA0]">{finished(p)?"Complete":!active(job,p)?"Waiting on dependencies":!p.revision?"Setup required":"Current station · "+title(p.plan.steps[p.completed].cell)}</div>
     {renderPart({job,part:p},cell)}
    </section>)}
   </div>
 </dialog>;
}
export default function MakerProjectViews({canClose,jobs,matrix,renderPart,busy,error,notice}:Props){
 const [pick,setPick]=useState<Picked|null>(null);
 const selected=jobs.find(j=>j.id===pick?.id);
 const open=(j:Job,cell=-1)=>setPick({id:j.id,cell});
 const groups=new Map<number,Job[]>();
 for(const j of jobs){const i=lane(j);groups.set(i,[...(groups.get(i)??[]),j])}
 const card=(j:Job)=><button key={j.id} type="button" onClick={()=>open(j)} className="block w-full overflow-hidden rounded-xl border border-[#354C62] bg-[#142A41] text-left shadow-sm transition hover:border-[#E47B72]">
   <Sketch name={j.name}/>
   <div className="space-y-3 p-3">
    <div className="break-all text-xs text-[#A2B8CF]">{j.ref}</div>
    <div className="break-words font-semibold">{j.name}</div>
    <Meter job={j}/>
    <div className="space-y-2">{j.parts.slice(0,4).map(p=><div key={p.key} className="flex items-start justify-between gap-2 text-xs">
      <span className="min-w-0 break-words text-[#C6D7EA]">{p.name}</span><span className={finished(p)?"text-[#81E4BF]":active(j,p)?"text-[#F2AAA0]":"text-[#FFD792]"}>{partLabel(j,p)}</span>
    </div>)}
    {j.parts.length>4&&<p className="text-xs">+ {j.parts.length-4} more</p>}</div>
    <div className="flex flex-wrap justify-between gap-1 border-t border-[#354C62] pt-3 text-xs text-[#BCD1E4]"><span>{summary(j)}</span><span>Operations →</span></div>
   </div>
 </button>;
 return <>
  <p className="text-sm text-[#B6CCDF]">{matrix?"Select a station to inspect its operations. A project can have several current stations.":"One card per project, placed at its earliest active station. Open a card to see parallel work."}</p>
  {matrix?<div className="overflow-x-auto rounded-xl border border-[#354C62]">
   <table className="w-full min-w-[930px] bg-[#0D1E31] text-left text-sm">
    <thead><tr className="text-[#BCD1E4]"><th className="p-4">Project</th>{cells.map((c,i)=><th className="p-3" key={c.name}>{title(i)}</th>)}<th className="p-4">Overall</th></tr></thead>
    <tbody>{jobs.map(j=><tr key={j.id} className="border-t border-[#283E54]">
      <th scope="row" className="max-w-xs p-4"><button type="button" onClick={()=>open(j)} className="w-full break-words text-left hover:underline">{j.name}<span className="mt-1 block break-all text-xs font-normal text-[#A2B8CF]">{j.ref} · {summary(j)}</span></button></th>
      {cells.map((c,i)=>{const [tone,label]=state(j,i);return <td key={c.name} className="p-2"><button type="button" disabled={tone==="skip"} aria-label={j.name+" "+title(i)+" "+label}
       className={"w-full whitespace-nowrap rounded-lg border px-3 py-2.5 text-xs font-semibold enabled:hover:brightness-125 "+colors[tone]} onClick={()=>open(j,i)}>{label}</button></td>})}
      <td className="min-w-32 p-4"><Meter job={j}/></td>
    </tr>)}</tbody>
   </table></div>:<>
    <div className="overflow-x-auto pb-3"><div className="grid min-w-[1140px] grid-cols-5 gap-3">
     {cells.map((c,i)=>{const list=groups.get(i)??[];return <section key={c.name} className="min-h-60 min-w-0 space-y-3 rounded-xl border border-[#283E54] border-t-4 border-t-[#E47B72] bg-[#101D2E] p-3">
      <h3 className="flex justify-between font-semibold">{title(i)}<span className="text-[#F2AAA0]">{list.length}</span></h3>
      {!list.length&&<p className="py-6 text-center text-xs text-[#A2B8CF]">No projects here</p>}{list.map(card)}
     </section>})}
    </div></div>
    {[-1,cells.length].map(n=>groups.has(n)&&<details key={n} open={n===-1}><summary className="cursor-pointer text-[#A5E9D1]">{n<0?"Waiting for dependencies":"Finished projects"} ({groups.get(n)?.length})</summary>
      <div className="mt-3 grid gap-3 md:grid-cols-3 xl:grid-cols-5">{groups.get(n)?.map(card)}</div></details>)}
   </>}
   {pick&&selected&&<ProjectDrawer canClose={canClose} job={selected} cell={pick.cell} close={()=>setPick(null)} all={()=>setPick({...pick,cell:-1})} renderPart={renderPart} busy={busy} error={error} notice={notice}/>}
 </>;
}

// OPOSSUM production closeout 066
