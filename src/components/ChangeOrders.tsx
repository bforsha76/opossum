"use client";
import {useState,useRef} from "react";
import {quote,fields,type Draft,type Change} from "@/lib/customerChanges";
import {WorkEditor,WorkSummary} from "./ChangeWork";
import type {Options} from "@/lib/changePlan";
type Data={options:Options;project:{name:string;value:string|null};original:string;delta:string;contract:string;locked:boolean;history:Change[]};
const blank:Draft={scope:"",materials:"0",labor:"0",hours:"0",other_cost:"0",markup:"0"};
const usd=(n:string|number)=>Number(n).toLocaleString("en-US",{style:"currency",currency:"USD"});
const box="block w-full rounded-lg border border-[#47647c] bg-[#081729] p-3 text-white";
const btn="rounded-lg border border-[#498578] bg-[#153938] px-4 py-2 font-semibold text-[#96f6ce] disabled:opacity-40";
const endpoint="/api/projects/change-orders";
export default function ChangeOrders({workspaceId,estimateId}:{workspaceId:string;estimateId:string}){
 const ref=useRef<HTMLDialogElement>(null);
 const [data,set]=useState<Data>(),[busy,wait]=useState(false),[err,fail]=useState(""),[draft,edit]=useState<Draft>(blank),[target,pick]=useState<Change>();
 let calc;try{calc=quote(draft)}catch{}
 async function run(action="",row?:Change){
  if(busy)return;
  let note="";
  if(["submitted","approved","declined","implemented"].includes(action)){
   const answer=window.prompt(({submitted:"Record who received the proposal and when. Send it separately.",approved:"Record the customer’s name, approval date and signed reference.",declined:"Record the customer’s decision and date.",implemented:"Confirm purchasing, materials and Maker instructions have been updated. Enter the work reference or explain why no changes are needed."} as Record<string,string>)[action]);
   if(answer===null)return;
   note=answer;
  }
  if(action==="approved"&&row&&data&&!window.confirm("Record customer approval of CO-"+row.num+" and change the contract from "+usd(data.contract)+" to "+usd(Number(data.contract)+Number(row.price))+(row.plan?" and apply the listed stock, draft orders and production changes?":"?")))return;
  if(action==="cancelled"&&!window.confirm("Cancel this proposal?"))return;
  wait(true);fail("");
  if(!action){set(undefined);ref.current?.showModal()}
  try{
   const ids={workspaceId,estimateId};
   const res=await fetch(endpoint+(action?"":"?"+new URLSearchParams(ids)),action?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...ids,action,num:row?.num??0,seq:row?.seq??0,last:data?.history[0]?.num??0,draft,note,expected:data?.contract,confirm:action==="approved"})}:{cache:"no-store"});
   const d=await res.json();if(!res.ok)throw Error(d.error);
   set(d);if(!action||action==="draft"){edit(blank);pick(undefined)}
  }catch(e){fail(e instanceof Error?e.message:"Refresh and try again.")}finally{wait(false)}
 }
 return <>
 <button type="button" className={btn+" ml-2"} onClick={()=>void run()}>Change orders</button>
 <dialog ref={ref} className="fixed inset-0 m-auto max-h-[90vh] w-[min(900px,95vw)] overflow-auto rounded-2xl border border-[#34516e] bg-[#0b1d31] text-left text-white backdrop:bg-black/70" aria-label="Customer change orders">
 <header className="sticky top-0 z-10 bg-[#122c45] p-5"><button type="button" className="float-right" onClick={()=>ref.current?.close()}>Close ×</button>
 <h2 className="text-xl font-bold">Customer change orders</h2>
 {busy&&<p>Working…</p>}{err&&<p role="alert" className="text-amber-200">{err}</p>}</header>
 {data&&<fieldset disabled={busy} className="space-y-5 p-5">
 <h3 className="text-lg font-bold">{data.project.name}</h3>
 <div className="flex flex-wrap justify-between gap-4 text-emerald-200"><span>Original award {usd(data.original)}</span><span>Approved changes {usd(data.delta)}</span><strong>Contract {usd(data.contract)}</strong></div>
 {(data.project.value==null||Number(data.project.value)!==Number(data.contract))&&<p className="text-amber-200">Reconcile the project value before recording approval.</p>}
 {!data.locked&&<section className={box+" space-y-3"}>
 <strong>{target?"Edit CO-"+target.num:"New proposal"}</strong>
 <textarea aria-label="Scope" className={box} placeholder="Describe what changes, quantities, components and delivery impact" maxLength={1500} value={draft.scope} onChange={e=>edit({...draft,scope:e.target.value})}/>
 <p className="text-sm text-sky-200">Enter changes only, including overhead in costs. Use negatives for credits. Hours adjust the plan separately. Avoid duplicating internal revisions.</p>
 <div className="grid grid-cols-2 gap-2 md:grid-cols-5">{fields.map((k,i)=><label key={k}>{["Materials $","Labor $","Hours","Other $","Markup %"][i]}<input inputMode="decimal" className={box} value={draft[k]} onChange={e=>edit({...draft,[k]:e.target.value})}/></label>)}</div>
 <WorkEditor options={data.options} estimate={estimateId} plan={draft.plan} change={plan=>edit({...draft,plan})}/>
 {calc&&<p>Cost {usd(calc.cost)} · Customer change {usd(calc.price)} · Proposed contract {usd(Number(data.contract)+calc.price)}</p>}
 <button type="button" className={btn} disabled={!calc} onClick={()=>void run("draft",target)}>Save draft</button>
 {target&&<button type="button" className="ml-4" onClick={()=>{pick(undefined);edit(blank)}}>Discard edits</button>}
 </section>}
 <p className="text-sm text-[#bad0e5]">Send proposals separately. Approval routes the change to Purchasing and Maker. Both teams confirm their work before closeout. Refresh by reopening this window.</p>
 {data.history.filter((r,i,all)=>all.findIndex(x=>x.num===r.num)===i).map(r=><article key={r.num} className={box+" space-y-3"}>
 <strong className="text-emerald-200">CO-{String(r.num).padStart(3,"0")} · {r.state} · {usd(r.price)}</strong>
 <p className="whitespace-pre-wrap">{r.scope}</p>
 <WorkSummary plan={r.plan}/>
 {r.applied&&<p className="text-emerald-200">{r.applied.orders.length} draft POs created · {r.applied.added} operations added</p>}
 {r.applied?.activity.map((text,i)=><p key={i} className="text-sm text-sky-200">{text}</p>)}
 <p>Materials {usd(r.materials)} · Labor {usd(r.labor)} · {r.hours} hr · Other {usd(r.other_cost)} · {r.markup}% markup</p>
 {r.state==="approved"&&<p className="text-amber-200">Routed to Projects → Purchasing and Maker. Awaiting handoff completion.</p>}
 <details><summary>History and references</summary>{data.history.filter(x=>x.num===r.num).map(x=><p key={x.seq}>{new Date(x.recorded_at).toLocaleString()} · {x.state} · {usd(x.price)} · {x.note||x.scope}</p>)}</details>
 {!data.locked&&<div className="flex flex-wrap gap-2">
 {["draft","submitted"].includes(r.state)&&<button type="button" className={btn} onClick={()=>{
 const proposal=[data.project.name+" · Change order "+r.num,r.scope,...(r.plan?[r.plan.component,...r.plan.items.map(x=>x.qty+" "+x.unit+" "+x.name),...r.plan.steps.map(x=>x.name)]:[]),"Price change "+usd(r.price),"Current contract "+usd(data.contract),"Proposed total "+usd(Number(data.contract)+Number(r.price)),"Please reply with your approval or decline, name and date."].join("\n");
 if(!navigator.clipboard){window.prompt("Copy proposal",proposal);return}
 void navigator.clipboard.writeText(proposal).then(()=>fail("Proposal copied. Send it separately.")).catch(()=>window.prompt("Copy proposal",proposal));
 }}>Copy customer proposal</button>}
 {r.state==="draft"&&<button className={btn} type="button" onClick={()=>{pick(r);edit(r);ref.current?.scrollTo(0,0)}}>Edit draft</button>}
 {(r.state==="draft"?[["submitted","Record sent"],["cancelled","Cancel"]]:r.state==="submitted"?[["approved","Record approval"],["declined","Record decline"],["cancelled","Cancel"]]:[]).map(([a,label])=><button key={a} disabled={!!target} className={btn} type="button" onClick={()=>void run(a,r)}>{label}</button>)}
 </div>}
 </article>)}
 </fieldset>}
 </dialog></>
}

// OPOSSUM customer change orders 068

// OPOSSUM change handoff 069

// OPOSSUM change automation 070
