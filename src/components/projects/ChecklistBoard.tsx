"use client";

import ProductionBoard from "./ProductionBoard";
import Link from "next/link";
import EngineeringRoutes from "./EngineeringRoutes";
import {useEffect,useState} from "react";

type Task={id:string;step:number;title:string;done:boolean};
type Milestone={key:string;name:string;percent:number;weight:number};
type Draft={num:string;supplier:string;item:string;qty:string;unit:string;cost:string|null};
export type Card={id:string;ref:string;name:string;stage:string;released:string|null;tasks:Task[];milestones:Milestone[];awaiting?:number;received?:number;drafts:Draft[];token:string};
const lanes=[["planning","Plan"],["design","Engineer"],["execution","Purchase"],["review","Review"]];
export function overall(card?:Card){
  if(!card?.milestones.some(m=>m.weight>0)) return "—";
  return Number(card.milestones.reduce((v,m)=>v+m.percent*m.weight/100,0).toFixed(2))+"%";
}
export function laneName(key:string){return lanes.find(([k])=>k===key)?.[1]??key;}
const laneFor=(n:number)=>n===1?"planning":n<=8?"design":n<=10?"execution":"review";
const button="rounded-lg border border-[#426584] px-3 py-2 text-xs font-semibold text-[#B4DAFF] hover:bg-[#234564] disabled:opacity-50";

import ChangeQueue from "@/components/ChangeQueue";
export default function ChecklistBoard({workspaceId,edit,maker=false,selected,cards,setCards,count}:{
 workspaceId:string;edit:boolean;maker?:boolean;selected?:string;cards:Card[];setCards:(v:Card[])=>void;count:number;
}){
 const [busy,setBusy]=useState(true);
 const [error,setError]=useState("");
 const [version,setVersion]=useState(0);
 const [routeReview,reviewRoute]=useState<{card:Card;task:Task}|null>(null);
 const requestKey=JSON.stringify([workspaceId,version,count,maker]);
 const [lastRequest,setLastRequest]=useState(requestKey);
 if(lastRequest!==requestKey){
   setLastRequest(requestKey);
   setBusy(true);
   setError("");
   reviewRoute(null);
 }
 const url="/api/projects/checklist";
 useEffect(()=>{
   if(maker)return;
   const controller=new AbortController();
   fetch(url+"?workspaceId="+encodeURIComponent(workspaceId),{cache:"no-store",signal:controller.signal})
    .then(async r=>{const data=await r.json();if(!r.ok)throw new Error(data.error);if(!controller.signal.aborted)setCards(data);})
    .catch(e=>{if(!controller.signal.aborted)setError(e.message);})
    .finally(()=>{if(!controller.signal.aborted)setBusy(false);});
   return ()=>controller.abort();
 },[workspaceId,version,count,setCards,maker]);
 if(maker)return <ProductionBoard workspaceId={workspaceId} edit={edit} selected={selected}/>;
 async function check(card:Card,t:Task,action="check"){
   if(!busy&&edit&&!t.done&&t.step===7&&action==="check"){
     reviewRoute({card,task:t});return;
   }
   if(busy||!edit)return;
   if(t.done){
     const later=card.tasks.filter(row=>row.done&&row.step>t.step);
     const purchasing=card.tasks.some(row=>row.done&&row.step>=8);
     if(later.length || purchasing || laneFor(t.step)!==card.stage){
       const message=["Reopen "+t.title+" for "+card.name+"?"];
       if(later.length) message.push("Also reopen: "+later.map(row=>row.title).join(", ")+".");
       if(laneFor(t.step)!==card.stage) message.push("Return to "+laneName(laneFor(t.step))+".");
       if(purchasing) message.push("Existing matches, stock reservations and POs stay in place. Review orders again before release.");
       if(!window.confirm(message.join("\n\n")))return;
     }
   }
   if(action==="place"){
     const refs=Array.from(new Set(card.drafts.map(d=>"PO-"+d.num.padStart(5,"0")+" · "+d.supplier)));
     if(!refs.length||!window.confirm("Mark these orders as placed for "+card.name+"?\n\n"+refs.join("\n")+"\n\nConfirm only orders already placed with suppliers. OPOSSUM does not email vendors. Production stays on hold."))return;
   }
   if(t.step===11&&action==="check"&&!window.confirm("Hand off "+card.name+" to Maker and release production?"))return;
   setBusy(true);setError("");
   try{
     const r=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},
       body:JSON.stringify({workspaceId,projectId:card.id,taskId:t.id,undo:t.done,expectedNext:card.tasks.find(row=>!row.done)?.id,expectedStage:card.stage,token:card.token,placeOrders:action==="place",reviewedCount:new Set(card.drafts.map(d=>d.num)).size,recheck:action==="recheck",skip:action==="skip"})});
     const data=await r.json();if(!r.ok)throw new Error(data.error);setCards(data);
   }catch(e){setError(e instanceof Error?e.message:"Refresh and try again.");}finally{setBusy(false);}
 }
 return <section className="my-6 rounded-2xl border border-[#294B6C] bg-[#0C2036] p-4 text-[#E8F2FF]">
{!maker&&edit&&<ChangeQueue key={workspaceId} workspaceId={workspaceId} team="purchase"/>}

  <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
   <h2 className="text-xl font-semibold">{maker?"Released to Maker":"Project Kanban"}</h2>
   <button type="button" className={button} disabled={busy} onClick={()=>setVersion(v=>v+1)}>{busy?"Updating…":"Refresh board"}</button>
  </div>
  {error&&<p role="alert" className="mb-4 text-[#FFB8AC]">{error}</p>}
  <div className={maker?"":"grid gap-3 md:grid-cols-2 xl:grid-cols-4"}>
   {(maker?[["review","Production queue"]]:lanes).map(([key,title])=>{
    const list=cards.filter(c=>c.stage===key&&(!maker||(c.released&&(!selected||selected===c.id))));
    return <section key={key} className="min-w-0 rounded-xl border border-[#2C4F70] border-t-4 border-t-[#59C7FA] bg-[#091A2C] p-3">
     <h3 className="mb-4 flex justify-between gap-1 text-sm font-semibold">{title}<span className="text-[#9BBBD7]">{list.length}</span></h3>
     {!list.length&&!busy&&<p className="text-xs text-[#A7C4DC]">No projects here</p>}
     {list.map(c=>{
       const next=c.tasks.find(t=>!t.done);
       const active=c.milestones.find(m=>m.key===key);
       const shown=c.tasks.filter(t=>laneFor(t.step)===key && !c.released);
       return <article key={c.id} className="mb-3 space-y-3 rounded-xl border border-[#395D7C] bg-[#142D48] p-3 text-sm">
        <Link href={"/projects/"+c.id} className="block break-words font-semibold hover:underline"><span className="block text-xs text-[#9DCCFF]">{c.ref}</span>{c.name}</Link>
        {key!=="review"&&active&&<div className="text-xs text-[#B8D6ED]">Milestone {Number(active.percent.toFixed(1))}% · Weight {active.weight}%
         <div className="mt-1 h-1.5 rounded bg-[#071625]"><div className="h-full rounded bg-[#59C7FA]" style={{width:active.percent+"%"}}/></div></div>}
        <details><summary className="cursor-pointer text-xs font-semibold text-[#80E5BF]">Project {overall(c)}</summary>
         {c.milestones.map(m=><p key={m.key} className="mt-1 text-xs">{m.name} · {Number(m.percent.toFixed(1))}% of {m.weight}%</p>)}
         {edit&&!maker&&!c.released&&c.tasks.filter(t=>t.done&&laneFor(t.step)!==key).map(t=>
           <label key={t.id} className="mt-2 flex items-start gap-2 text-xs text-[#B8D6ED]">
             <input type="checkbox" checked={t.done} disabled={busy} onChange={()=>void check(c,t)} className="accent-[#51CDA3]"/>
             {t.title}
           </label>)}
        </details>
        {key==="review"&&<p className="text-xs text-[#B8D6ED]">{c.released?"Released to Maker":"Awaiting final review · Production is on hold"}</p>}
        {key==="design"&&edit&&!c.released&&<><EngineeringRoutes key={workspaceId+c.id} workspaceId={workspaceId} projectId={c.id}/>
          {routeReview?.card.id===c.id&&<EngineeringRoutes key={"review-"+c.id} workspaceId={workspaceId} projectId={c.id}
            onDecision={approved=>{reviewRoute(null);if(approved)void check(routeReview.card,routeReview.task,"approved");}}/>}
        </>}
        {key==="design"&&next?.step===8&&<>
         <Link className="block text-[#9DCCFF] underline" href={"/projects/"+c.id+"/materials"}>Open materials</Link>
          <p className="text-xs text-[#BCD2E5]">Check Match materials to link exact catalog SKUs and compatible units. Open materials to resolve exceptions. Stock is reserved in Purchase.</p>
        </>}
        {key==="execution"&&<>
         <Link className="block text-[#9DCCFF] underline" href={"/projects/"+c.id+"/materials"}>Open materials</Link>
         {next?.step===9&&<p className="text-xs text-[#BCD2E5]">Purchase materials reserves available stock and drafts orders for shortages. Orders remain drafts until handoff.</p>}
         {c.drafts.map((d,i)=><p key={i} className="rounded bg-[#0C2036] p-2 text-xs">PO {d.num} · {d.supplier}<br/>{d.item} · {Number(d.qty)} {d.unit} × {d.cost===null?"Unpriced":"$"+d.cost}</p>)}
         {next?.step===10&&c.drafts.length>0&&<>
           <p className="text-xs text-[#BDD8F0]">Review each draft. Place the orders with your suppliers, then record them here. No email will be sent.</p>
           {edit&&<button type="button" disabled={busy} className={button} onClick={()=>void check(c,next,"place")}>Mark reviewed POs ordered</button>}
         </>}
         {!!c.awaiting&&<p role="status" className="text-xs text-amber-200">Awaiting receipt · {c.awaiting} open PO(s). Receive and reserve in Suppliers, then refresh this board.</p>}
         {next?.step===10&&!c.drafts.length&&!c.awaiting&&<p className="text-xs text-[#80E5BF]">{c.received?"Orders received.":"No outstanding orders."} Confirm below to move to Review.</p>}
         <Link href="/suppliers?from=projects" className="block text-xs text-[#9DCCFF] underline">Vendors and orders</Link>
        </>}
        {shown.map(t=><div key={t.id}>
          <label className="flex items-start gap-2 leading-5"><input className="mt-1 accent-[#51CDA3]" type="checkbox" checked={t.done} disabled={!edit||busy||(!t.done&&t!==next)||(!t.done&&t.step>=10&&(c.drafts.length>0||!!c.awaiting))} onChange={()=>void check(c,t)}/>
            <span className={t.done?"text-[#80E5BF]":""}>{laneFor(t.step)!==key?"Verify earlier step · ":""}{t.step===10?(c.drafts.length?"Review purchase orders":c.awaiting?"Waiting for receipt":"Confirm materials ready for Review"):t.title}</span></label>
          {t.step===5&&t===next&&edit&&<button type="button" className={button} disabled={busy} onClick={()=>void check(c,t,"skip")}>No revision needed</button>}
        </div>)}
        {next&&next.step>=10&&(key==="execution"||key==="review")&&edit&&<button type="button" disabled={busy} className={button} onClick={()=>void check(c,next,"recheck")}>{key==="review"?"Return to Purchase and recheck":"Recheck materials"}</button>}
        {key==="review"&&!c.released&&(c.drafts.length>0||!!c.awaiting)&&<p className="text-xs text-amber-200">Orders are outstanding. Return to Purchase and recheck before handoff.</p>}
        {key==="review"&&<Link href={"/projects/"+c.id} className="block text-xs text-[#9DCCFF] underline">Review milestone and tasks</Link>}
        {c.released&&<Link className="block text-[#E47B72] underline" href={"/maker?projectId="+c.id}>View production</Link>}
        {c.released&&<Link className="block text-[#E47B72] underline" href={"/maker/material-pulls?projectId="+c.id}>Maker material pulls</Link>}
       </article>;
     })}
    </section>;
   })}
  </div>
 </section>;
}
// Engineering match 062

// Engineering routing v1

// OPOSSUM order before Maker v1

// OPOSSUM engineering automatic matches v1

// OPOSSUM Engineering handoff v2

// OPOSSUM change handoff 069
