"use client";
import Link from "next/link";
import {useCallback,useEffect,useRef,useState} from "react";
import {WorkSummary} from "./ChangeWork";
import type {Package} from "@/lib/changePlan";
type Item={plan?:Package|null;id:string;ref:string;name:string;num:number;seq:number;scope:string;materials:string|null;hours:string;released:boolean;own:string|null;other:string|null};
const url="/api/projects/change-handoffs";
export default function ChangeQueue({workspaceId,team,show}:{workspaceId:string;team:"purchase"|"maker";show?:(id:string)=>void}){
 const [items,set]=useState<Item[]>([]),[message,say]=useState(""),[busy,wait]=useState(false),[draft,edit]=useState<Record<string,string>>({});
 const serial=useRef({value:0}),saving=useRef(false);
 const maker=team==="maker",title=maker?"Maker":"Purchasing",other=maker?"Purchasing":"Maker";
 const load=useCallback(async(row?:Item,note?:string)=>{
  if(saving.current)return;
  const id=++serial.current.value;
  if(row){saving.current=true;wait(true);say("")}
  try{
   const res=await fetch(url+(row?"":"?"+new URLSearchParams({workspaceId,team})),row?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({workspaceId,team,projectId:row.id,num:row.num,seq:row.seq,note})}:{cache:"no-store"});
   if(id!==serial.current.value)return;
   if(res.status===403&&!row){set([]);say("");return}
   const data=await res.json();
   if(id!==serial.current.value)return;
   if(!res.ok)throw Error(data.error);
   set(data.rows);
   if(row)say(data.finished?"Both teams confirmed. Handoff complete.":title+" confirmed. Waiting for "+other+".");
   else say("");
  }catch(e){if(id===serial.current.value)say(e instanceof Error?e.message:"Refresh the queue.")}
  finally{if(row){saving.current=false;wait(false)}}
 },[workspaceId,team,title,other]);
 useEffect(()=>{
  const sequence=serial.current;
  const refresh=()=>{if(!document.hidden)void load()};
  refresh();const timer=setInterval(refresh,60000);
  window.addEventListener("focus",refresh);
  return ()=>{sequence.value++;clearInterval(timer);window.removeEventListener("focus",refresh)};
 },[load]);
 if(!items.length&&!message)return null;
 const accent=maker?"#f29991":"#75d2fc";
 return <section className="my-4 space-y-3 rounded-xl border border-[#36516d] bg-[#10253c] p-4 text-left text-white" style={{borderTop:"4px solid "+accent}}>
 <div className="flex flex-wrap justify-between gap-3"><h3 className="font-bold" style={{color:accent}}>{title} · Approved changes · {items.filter(i=>!i.own).length} pending</h3>
 <button type="button" disabled={busy} className="underline" onClick={()=>void load()}>Refresh changes</button></div>
 <p role="status" className="text-amber-200">{message}</p>
 {items.map(r=>{
  const k=r.id+"-"+r.num+"-"+r.seq,note=draft[k]??"";
  return <article key={k} className="space-y-2 rounded-lg bg-[#081829] p-4 text-sm">
  <strong>{r.name} · CO-{String(r.num).padStart(3,"0")}</strong>
  <p className="text-slate-300">{r.ref} · {maker?"Planned labor change "+Number(r.hours)+" hr":"Material budget change "+Number(r.materials).toLocaleString("en-US",{style:"currency",currency:"USD"})}</p>
  <p className="whitespace-pre-wrap break-words">{r.scope}</p><WorkSummary plan={r.plan}/>
  <p style={{color:accent}}>{other} · {r.other??"Pending"}</p>
  <div className="flex flex-wrap gap-4 text-sky-200 underline">
   <Link href={"/projects/"+r.id}>Open project</Link>
   {maker?(r.released&&show?<button type="button" onClick={()=>show(r.id)}>Show on production floor</button>:<span>Awaiting project release</span>):<>
    <Link href={"/projects/"+r.id+"/materials"}>Review materials</Link>
    <Link href="/suppliers?from=projects">Vendors and orders</Link></>}
  </div>
  {r.own?<p className="text-emerald-300">Confirmed · {r.own}</p>:<>
   <p>{maker?"Check drawings, routing, labor and affected work before confirming.":"Review stock, shortages and existing orders before confirming."} This records your review only.</p>
   <label className="block">Work reference, action taken or reason no change is needed
    <input className="mt-1 block w-full rounded-lg border border-[#446584] bg-[#10253c] p-2" maxLength={500} value={note} onChange={e=>edit({...draft,[k]:e.target.value})}/></label>
   <button type="button" className="rounded-lg px-3 py-2 font-semibold text-[#071525] disabled:opacity-40" style={{background:accent}} disabled={busy||note.trim().length<3} onClick={()=>{if(window.confirm("Confirm "+title+" has addressed CO-"+r.num+" for "+r.name+"?"))void load(r,note)}}>Confirm {title} review</button>
  </>}
  </article>
 })}
 </section>
}

// OPOSSUM change handoff 069

// OPOSSUM change automation 070
