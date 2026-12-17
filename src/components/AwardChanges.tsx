"use client";
import ChangeOrders from "./ChangeOrders";
import {useRef,useState} from "react";
type Costs={contract:string;base:string;current_cost:string;addition:string;revised:string};
type Line={description:string;quantity:string;unit:string;unitCost:string;extendedCost:string};
type Data={revision:string;name:string;block:string;costs:Costs;parts:{id:string;name:string}[];
 catalog:{id:string;name:string;sku:string;unit:string;cost:string;revision:number}[];
 history:{seq:number;component:string;reason:string;sku:string;line:Line;approvedAt:string}[]};
const money=(v:string|number)=>Number(v).toLocaleString("en-US",{style:"currency",currency:"USD"});
const margin=(v:string,c:string)=>Number(v)>0?((1-Number(c)/Number(v))*100).toFixed(2)+"%":"—";
const field="block w-full mt-1 rounded-lg border border-[#426180] bg-[#091829] px-3 py-2";
const btn="rounded-lg border border-[#488773] bg-[#153D39] px-3 py-2 font-semibold text-[#95F3CA] disabled:opacity-50";
const endpoint="/api/estimates/material-revisions";
export default function AwardChanges({workspaceId,estimateId}:{workspaceId:string;estimateId:string}){
 const dialog=useRef<HTMLDialogElement>(null);
 const [data,set]=useState<Data|null>(null),[busy,wait]=useState(false),[error,fail]=useState(""),[notice,notify]=useState("");
 const [component,part]=useState(""),[material,pick]=useState(""),[quantity,qty]=useState(""),[price,cost]=useState(""),[reason,why]=useState("");
 const [preview,review]=useState<{line:Line;costs:Costs}|null>(null);
 const item=data?.catalog.find(m=>m.id===material);
 async function run(action="load"){
  if(busy)return;
  wait(true);fail("");notify("");
  if(action==="load"){dialog.current?.showModal();set(null);review(null);}
  try{
   async function send(write:boolean){
    const res=await fetch(endpoint+(write?"":"?"+new URLSearchParams({workspaceId,estimateId})),write?
     {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({workspaceId,estimateId,version:data?.history.length,
       revision:data?.revision,component,material,catalogRevision:item?.revision,quantity,price,reason,action})}:{cache:"no-store"});
    const body=await res.json();
    if(!res.ok)throw Error(body.error||"Refresh the estimate.");
    return body;
   }
   if(action==="preview"){review(await send(true));return;}
   if(action==="approve"){
    const result=await send(true);
    notify("Internal revision "+result.seq+" saved. Refresh open project tabs before matching materials.");
    review(null);set(null);
   }
   const d:Data=await send(false);set(d);part(d.parts.length===1?d.parts[0].id:"");pick("");qty("");cost("");why("");
  }catch(e){fail(e instanceof Error?e.message:"Reopen to check revision history.");}
  finally{wait(false);}
 }
 return <div className="mt-3">
  <button type="button" className={btn} disabled={busy} onClick={()=>void run()}>Post-award revisions</button>
  <ChangeOrders workspaceId={workspaceId} estimateId={estimateId}/>
  <dialog ref={dialog} aria-label="Post-award revisions" onCancel={e=>{if(busy)e.preventDefault()}}
   className="fixed inset-0 m-auto w-[min(94vw,720px)] max-h-[90dvh] overflow-auto rounded-2xl border border-[#426180] bg-[#0D2137] text-sm text-[#EDF5FF] backdrop:bg-black/70">
   <header className="sticky top-0 flex items-center justify-between bg-[#142D46] p-5"><h2 className="text-xl font-semibold">Post-award revisions</h2>
    <button type="button" disabled={busy} onClick={()=>dialog.current?.close()}>Close</button></header>
   <div className="space-y-4 p-5">
    {notice&&<p role="status" className="text-emerald-300">{notice}</p>}
    {data&&<>
     <h3 className="font-semibold">{data.name} · Awarded Rev {data.revision}</h3>
     <p>Contract {money(data.costs.contract)} · Original cost {money(data.costs.base)} · Current cost {money(data.costs.current_cost)}</p>
     {data.history.map(h=><div key={h.seq} className="rounded-lg bg-[#173249] p-3">
      <strong>Internal revision {h.seq} · {data.parts.find(p=>p.id===h.component)?.name} · {new Date(h.approvedAt).toLocaleDateString()}</strong>
      <p>{h.line.description} · {h.sku} · {Number(h.line.quantity)} {h.line.unit} · {money(h.line.extendedCost)}</p><p>{h.reason}</p></div>)}
     {data.block?<p>{data.block}</p>:<>
     <h3 className="text-base font-bold text-[#95F3CA]">Estimating correction · Add material</h3>
     <fieldset disabled={busy||!!preview} className="grid gap-3 sm:grid-cols-2">
      <label>Component<select className={field} value={component} onChange={e=>part(e.target.value)}><option value="">Choose component</option>
       {data.parts.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      <label>Shared catalog<select className={field} value={material} onChange={e=>{pick(e.target.value);cost(data.catalog.find(m=>m.id===e.target.value)?.cost??"")}}>
       <option value="">Choose material</option>{data.catalog.map(m=><option value={m.id} key={m.id}>{m.name} · {m.sku}</option>)}</select></label>
      <label>Quantity {item?.unit}<input className={field} inputMode="decimal" value={quantity} onChange={e=>qty(e.target.value)}/></label>
      <label>Internal unit cost (USD)<input className={field} value={price} inputMode="decimal" onChange={e=>cost(e.target.value)}/></label>
      <label className="sm:col-span-2">Reason<input className={field} maxLength={500} value={reason} onChange={e=>why(e.target.value)}/></label>
     </fieldset>
     <p>Uses the saved catalog cost. Verify it before approval. Missing items can be imported under Inventory → Estimate Materials.</p>
     {preview?<div className="space-y-3 rounded-lg border border-[#488773] p-4">
      <p>{preview.line.description} · {quantity} {preview.line.unit} · +{money(preview.costs.addition)} direct cost</p>
      <p>Cost with overhead {money(preview.costs.current_cost)} → {money(preview.costs.revised)}</p>
      <p>Margin {margin(preview.costs.contract,preview.costs.current_cost)} → {margin(preview.costs.contract,preview.costs.revised)}</p>
      <p>Contract stays at {money(preview.costs.contract)}. Approval adds this requirement to the project and preserves the award.</p>
      <button type="button" disabled={busy} className={btn} onClick={()=>void run("approve")}>Approve internal revision</button>
      <button type="button" disabled={busy} className="ml-4 underline" onClick={()=>review(null)}>Edit</button>
     </div>:<button type="button" className={btn} disabled={busy||!component||!item||!quantity||!price||!reason.trim()} onClick={()=>void run("preview")}>Review revision</button>}
     </>}
    </>}
    {busy&&<p role="status">Updating…</p>}
    {error&&<p role="alert" className="text-red-200">{error}</p>}
   </div>
  </dialog>
 </div>;
}

// OPOSSUM post-award materials 065

// OPOSSUM customer change orders 068
