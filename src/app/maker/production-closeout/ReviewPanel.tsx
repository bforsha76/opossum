"use client";
import Link from "next/link";
import {useEffect,useState} from "react";
import ProjectLaborCost from "@/components/projects/ProjectLaborCost";
import {timeDefaults,laborChanged,totals,initialRates,atReceipt,type Actual,type Review} from "@/lib/maker/productionCloseout";
const usd=(x:number|string)=>Number(x).toLocaleString("en-US",{style:"currency",currency:"USD"});
const blank:Actual={hours:"",labor:"",other:"",overhead:"",notes:"",rates:{}};
const field="mt-1 block w-full rounded-lg border border-[#426380] bg-[#08182C] p-2 text-white";
const panel="space-y-3 rounded-xl border border-[#325675] bg-[#10253D] p-5";
type Data=Review&{closed?:boolean;actual?:Actual};
export default function ReviewPanel({workspaceId,projectId}:{workspaceId:string;projectId:string}){
 return <ProjectReview key={workspaceId+":"+projectId} workspaceId={workspaceId} projectId={projectId}/>;
}
function ProjectReview({workspaceId,projectId}:{workspaceId:string;projectId:string}){
 const [d,set]=useState<Data|null>(null),[a,edit]=useState(blank),[error,fail]=useState(""),[busy,wait]=useState(false);
 const endpoint="/api/projects/production-closeout";
 useEffect(()=>{
  const c=new AbortController();
  void fetch(endpoint+"?"+new URLSearchParams({workspaceId,projectId}),{cache:"no-store",signal:c.signal}).then(async res=>{
   const data=await res.json();
   if(!res.ok)throw Error(data.error);
   if(!c.signal.aborted){set(data);edit(data.actual??{...blank,...timeDefaults(data.time),rates:initialRates(data.rows)})}
  }).catch(e=>{if(!c.signal.aborted)fail(e.message)});
  return ()=>c.abort();
 },[workspaceId,projectId]);
 if(!d||d.projectId!==projectId)return <p role="status">{error||"Loading closeout…"}</p>;
 let result:ReturnType<typeof totals>|undefined;
 try{result=totals(d,a)}catch{/* Incomplete entries */}
 const changed=laborChanged(d.time,a);
 const ready=(!changed||!!a.laborReason?.trim())&&result&&!d.blocks.length&&!busy;
 async function restoreAward(){
  if(!d?.restore||busy||d.closed)return;
  if(!window.confirm("Confirm the approved contract for "+d.name+" is "+usd(d.contract)+" and no approved change supersedes it. Replace "+usd(d.restore.value)+" with "+usd(d.contract)+" in Projects? This records an audit entry and leaves production open."))return;
  wait(true);fail("");
  try{
   const res=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({workspaceId,projectId,action:"restoreAward",version:d.version,expected:d.restore.value,contract:d.contract,confirm:true})});
   const result=await res.json();
   if(!res.ok||!result.restored)throw Error(result.error||"Refresh to check project status.");
   const check=await fetch(endpoint+"?"+new URLSearchParams({workspaceId,projectId}),{cache:"no-store"});
   const fresh=await check.json();
   if(!check.ok||fresh.closed||fresh.restore)throw Error("Value saved. Reload to check project status.");
   set(fresh);
  }catch(e){fail(e instanceof Error?e.message:"Reload to check the project.")}finally{wait(false)}
 }
 async function close(){
  if(!ready||!d||d.closed||!window.confirm("Complete "+d.name+" and save this permanent Knowledge record? This removes the project from the active Maker board."))return;
  wait(true);fail("");
  try{
   const res=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({workspaceId,projectId,confirm:true,version:d.version,actual:a})});
   const data=await res.json();
   if(!res.ok)throw Error(data.error);
   set(data);edit(data.actual);
  }catch(e){fail(e instanceof Error?e.message:"Reload to check status.")}finally{wait(false)}
 }
 return <div className="space-y-4">
  <h2 className="text-xl font-bold">{d.ref} · {d.name}</h2>
  {d.closed?<p role="status" className="text-emerald-300">Completed · Saved to Knowledge</p>:<>

   {d.blocks.some(b=>b.startsWith("Project value "))&&<Link href={"/projects/"+encodeURIComponent(projectId)} target="_blank" rel="noopener" className="inline-block text-sky-200 underline">Review project in Projects ↗</Link>}
   {d.restore&&<div className="space-y-2 rounded-xl border border-amber-400/40 p-4">
    <p>The original project value matches awarded revision {d.restore.revision}. The current value matches a later estimate. Verify the signed contract and any approved changes first.</p>
    <button type="button" disabled={busy} onClick={()=>void restoreAward()} className="rounded-lg bg-[#EA8C81] px-4 py-2 font-bold text-[#09192A] disabled:opacity-50">Restore awarded value · {usd(d.contract)}</button>
   </div>}
   {d.blocks.map((b,i)=><p key={i} className="rounded-lg border border-[#80632D] bg-[#322B20] p-3 text-[#FFE2A3]">{b}</p>)}
   <div className="flex flex-wrap gap-5 text-[#92CEFF] underline">
    <Link href={"/maker/material-pulls?projectId="+projectId}>Return unused stock</Link>
    <Link href={"/maker/material-closeout?projectId="+projectId}>Confirm materials and scrap</Link>
    <Link href="/suppliers">Purchase orders</Link>
   </div>
  </>}
  <section className={panel}>
    <h3 className="text-lg font-semibold">Award and production plan</h3>
    {!!d.changes?.length&&<div className="space-y-2"><strong>Original award {usd(d.award??d.contract)}</strong>
    {d.changes.map(c=><p key={c.num}>CO-{c.num} · {c.state} · {usd(c.price)} · {c.hours} hr · {c.scope}</p>)}
    <p>Manage changes next to Post-award revisions in the awarded estimate.</p></div>}
    <p>Contract {usd(d.contract)} · Original cost {usd(d.original)} · Revised budget {usd(d.budget)} · Planned labor {Number(d.hours.toFixed(2))} hr</p>
  </section>
  <fieldset disabled={d.closed||busy} className={panel}>
   <h3 className="text-lg font-semibold">Material reconciliation</h3>
   <p className="text-sm text-[#BDD1E4]">Receipt prices are weighted by quantity used or scrapped. Edit a rate to override it for this job only. Returned stock is excluded.</p>
   {!d.rows.length&&<p>No material movements.</p>}
   {d.rows.map(r=><div key={r.itemId} className="grid gap-3 border-t border-[#31506B] py-3 md:grid-cols-[1fr_200px]">
    <div><strong>{r.name} · {r.unit}</strong>
     <p>Issued {Number(r.issued)} · Returned {Number(r.returned)} · Used {r.used?Number(r.used):"Pending"} · Scrap {r.scrap?Number(r.scrap):"Pending"}</p>
     {r.hint!=null&&<p className="text-sm text-[#A8C8E3]">Receipt reference ${r.hint} per {r.unit}</p>}</div>
    {Number(r.issued)>Number(r.returned)&&<div><label>Actual $ / {r.unit}<input className={field} inputMode="decimal" value={a.rates[r.itemId]??""} onChange={e=>edit({...a,rates:{...a.rates,[r.itemId]:e.target.value}})}/></label>
      {r.receiptCents==null?<p className="mt-1 text-sm text-amber-200">{d.closed?"Recorded cost":"Manual cost required · incomplete receipt pricing"}</p>:
       atReceipt(r,a.rates[r.itemId])?<p className="mt-1 text-sm text-emerald-300">From receipts · {usd(Number(r.receiptCents)/100)}</p>:
       <div className="mt-1 text-sm text-amber-200">{a.rates[r.itemId]?"Manual override":"Enter a rate"} {!d.closed&&<button type="button" className="underline text-[#A5D4FF]" onClick={()=>edit({...a,rates:{...a.rates,[r.itemId]:String(r.hint)}})}>Restore receipt price</button>}</div>}
     </div>}
   </div>)}
  </fieldset>
  <fieldset disabled={d.closed||busy} className={panel}>
   <h3 className="text-lg font-semibold">Actual hours and costs</h3>
   {d.time&&<div className="space-y-2 rounded-lg border border-[#426380] p-3">
    <strong>Employee time · {Number(d.time.reviewedHours)} reviewed hours</strong>
    {d.time.openPunches||d.time.unreviewedPunches?<p>Finish and review shifts, then reload this page.</p>:
     !Number(d.time.reviewedHours)?<p>No reviewed project time. Enter verified hours and labor cost manually.</p>:
     Number(d.time.unpricedHours)>0?<p className="text-amber-200">{d.time.unpricedHours} hr without a rate at clock-in. Enter the full labor cost for this job and explain the source.</p>:
     <p>Calculated labor {usd(d.time.knownCost)} · Workspace rate at each clock-in</p>}
    {!d.closed&&<>
     <Link className="underline text-sky-200" href="/people/time" target="_blank" rel="noopener">Open People time clock ↗</Link>
     <details><summary className="cursor-pointer text-sky-200">Process breakdown and workspace rate</summary>
      <ProjectLaborCost workspaceId={workspaceId} projectId={projectId}/>
     </details>
     {changed&&<button type="button" className="underline" onClick={()=>edit({...a,...timeDefaults(d.time),laborReason:""})}>Reset to time records</button>}
    </>}
    {(changed||a.laborReason)&&<label className="block">Labor adjustment reason
      <input className={field} maxLength={500} value={a.laborReason??""} onChange={e=>edit({...a,laborReason:e.target.value})}/></label>}
   </div>}
   <p className="text-sm text-[#BDD1E4]">Enter verified totals for the whole job. Use 0 for costs that do not apply. Count each expense once.</p>
   <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
    {(["hours","labor","overhead","other"] as const).map((k,i)=><label key={k}>{["Labor hours","Total labor ($)","Overhead ($)","Other costs ($)"][i]}
      <input className={field} value={a[k]} inputMode="decimal" onChange={e=>edit({...a,[k]:e.target.value})}/></label>)}
   </div>
   <label className="block">Lessons for the next estimate<textarea className={field} maxLength={2000} value={a.notes} onChange={e=>edit({...a,notes:e.target.value})}/></label>
  </fieldset>
  <section className={panel}>
   {result?<>
    <p>Materials {usd(result.materials)} · Total cost {usd(result.total)}</p>
    <p>Actual minus plan · {result.hourDelta} hr · {usd(result.costDelta)}</p>
    <p className={"text-xl font-bold "+(result.profit<0?"text-red-300":"text-emerald-300")}>Job profit {usd(result.profit)} · Margin {result.margin===null?"N/A":result.margin+"%"}</p>
   </>:<p>Confirm material totals and enter all actuals for the final comparison. Use positive hours and dollar totals to the cent.</p>}
   {error&&<p role="alert" className="text-red-200">{error}</p>}
   {!d.closed&&<button type="button" disabled={!ready} onClick={()=>void close()} className="rounded-lg bg-[#EA8C81] px-4 py-3 font-bold text-[#09192A] disabled:opacity-40">{busy?"Saving…":"Complete project and save to Knowledge"}</button>}
  </section>
 </div>
}

// OPOSSUM production closeout 066

// OPOSSUM closeout contrast v1

// OPOSSUM receipt rates v1

// OPOSSUM reviewed time closeout v1

// OPOSSUM closeout value comparison v1

// OPOSSUM verified award reconciliation v1

// OPOSSUM customer change orders 068
