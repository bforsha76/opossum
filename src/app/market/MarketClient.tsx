"use client";
import Link from "next/link";
import {useEffect,useRef,useState,type FormEvent,type ReactNode} from "react";
import {ModulePage,ModuleHeader} from "@/components/ui/OpossumUI";
import {getModuleDefinition} from "@/lib/config/modules";
import {stages,stageNames,pipelineMetrics,marketRoles,type MarketData,type MarketKind,type Customer,type Contact,type Opportunity,type Activity,type Stage} from "@/lib/market/model";

type Row=Customer|Contact|Opportunity|Activity;
type EditorState={entity:MarketKind;row?:Row;customerId?:string;kind?:Activity["kind"]};
type Tab="pipeline"|"customers"|"followups"|"communications"|"archived";
const tabs:Record<Tab,string>={pipeline:"Sales pipeline",customers:"Customers & contacts",followups:"Follow-ups",communications:"Communications",archived:"Archived"};
const card="min-w-0 rounded-xl border border-[#294A70] bg-[#10263E] p-4 sm:p-5";
const button="inline-flex items-center justify-center rounded-lg border border-[#416D91] px-3 py-2 text-sm font-semibold text-[#E8F2FF] hover:bg-[#173B5B] disabled:opacity-40";
const primary="inline-flex items-center justify-center rounded-lg border border-[#00D8E8] bg-[#00D8E8] px-3 py-2 text-sm font-semibold text-[#071525] hover:bg-[#70F0F7] disabled:opacity-40";
const danger=button+" border-[#96505E] text-rose-200 hover:bg-[#492D39]";
const field="block w-full rounded-lg border border-[#416D91] bg-[#08182B] px-3 py-2.5 text-sm text-[#E8F2FF]";
const muted="text-sm text-[#A7C4DC]";
const money=(v:string|number)=>Number(v).toLocaleString("en-US",{style:"currency",currency:"USD"});
function localDay(){const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");}
function formatPhone(value:string){
 // Format domestic numbers without destroying international numbers or extensions.
 if(!/^[+\d().\s-]*$/.test(value))return value;
 const digits=value.replace(/\D/g,"");
 if((value.trimStart().startsWith("+")||digits.length>10)&&!(digits.length===11&&digits.startsWith("1")))return value;
 const national=digits.length===11?digits.slice(1):digits;
 if(!national)return "";
 if(national.length<4)return "("+national;
 if(national.length<7)return "("+national.slice(0,3)+") "+national.slice(3);
 return "("+national.slice(0,3)+") "+national.slice(3,6)+"-"+national.slice(6);
}
function formatDay(day:string|null){return day?new Date(day+"T12:00:00Z").toLocaleDateString(undefined,{month:"short",day:"numeric",year:"numeric",timeZone:"UTC"}):"Not set";}
const stageColor:Record<Stage,string>={lead:"#9FB5CB",qualified:"#7DD3FC",estimating:"#B49AFF",proposal:"#F2B86B",negotiation:"#E6D58A",won:"#5DDDB6",lost:"#E47B72"};
function Field({label,children}:{label:string;children:ReactNode}){return <label className="block space-y-1 text-xs font-medium text-[#A7C4DC]">{label}{children}</label>;}
function Editor({state,data,busy,error,onClose,onSave}:{state:EditorState;data:MarketData;busy:boolean;error:string;onClose:()=>void;onSave:(fields:Record<string,unknown>)=>void}){
 const dialog=useRef<HTMLDialogElement>(null);
 const {entity,row}=state;
 const c=row as Customer|undefined,contact=row as Contact|undefined,o=row as Opportunity|undefined,a=row as Activity|undefined;
 const [customerId,setCustomerId]=useState(state.customerId??(row&&"customerId" in row?row.customerId:""));
 const [kind,setKind]=useState<Activity["kind"]>(state.kind??a?.kind??"follow_up");
 const customers=data.customers.filter(x=>!x.archived||x.id===customerId);
 const contacts=data.contacts.filter(x=>x.customerId===customerId&&(!x.archived||x.id===o?.contactId));
 const opportunities=data.opportunities.filter(x=>x.customerId===customerId&&(!x.archived||x.id===a?.opportunityId));
 useEffect(()=>{dialog.current?.showModal();},[]);
 function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();
  const fields:Record<string,unknown>=Object.fromEntries(new FormData(e.currentTarget));
  if(entity!=="customer")fields.customerId=customerId;
  if(entity==="activity")fields.kind=kind;
  if(entity==="opportunity")fields.probability=Number(fields.probability);
  onSave({entity,action:row?"update":"create",...(row?{id:row.id,revision:row.revision}:{}),...fields});
 }
 return <dialog ref={dialog} onCancel={e=>{e.preventDefault();if(!busy)onClose();}} className="fixed inset-0 m-auto max-h-[90dvh] w-[min(94vw,640px)] overflow-auto rounded-2xl border border-[#416D91] bg-[#10263E] p-5 text-[#E8F2FF] shadow-2xl backdrop:bg-black/70 sm:p-7">
  <form onSubmit={submit} className="space-y-4">
   <div className="flex items-center justify-between gap-3"><h2 className="text-xl font-semibold">{row?"Edit":"New"} {entity==="activity"?(kind==="follow_up"?"follow-up":"communication"):entity}</h2><button type="button" disabled={busy} className={button} onClick={onClose}>Cancel</button></div>
   {entity!=="customer"&&<Field label="Customer"><select required value={customerId} onChange={e=>setCustomerId(e.target.value)} disabled={!!row||busy} className={field}><option value="">Select customer</option>{customers.map(x=><option key={x.id} value={x.id}>{x.name}{x.archived?" (archived)":""}</option>)}</select></Field>}
   {entity==="customer"&&<>
    <Field label="Customer or company name"><input name="name" required maxLength={200} className={field} defaultValue={c?.name}/></Field>
    <Field label="Customer type"><select name="kind" className={field} defaultValue={c?.kind??"company"}><option value="company">Company</option><option value="individual">Individual</option></select></Field>
    <div className="grid gap-3 sm:grid-cols-2"><Field label="Email"><input name="email" type="email" maxLength={254} className={field} defaultValue={c?.email}/></Field><Field label="Phone"><input name="phone" type="tel" inputMode="tel" autoComplete="tel" maxLength={80} className={field} defaultValue={formatPhone(c?.phone??"")} onChange={e=>{e.currentTarget.value=formatPhone(e.currentTarget.value)}} placeholder="(512) 555-9999"/></Field></div>
    <Field label="Billing / mailing address"><textarea name="address" rows={2} maxLength={1000} className={field} defaultValue={c?.address}/></Field>
    <Field label="Customer notes"><textarea name="notes" rows={3} maxLength={2000} className={field} defaultValue={c?.notes}/></Field>
   </>}
   {entity==="contact"&&<>
    <Field label="Contact name"><input name="name" required maxLength={200} className={field} defaultValue={contact?.name}/></Field><Field label="Position / title"><input name="title" maxLength={150} className={field} defaultValue={contact?.title}/></Field>
    <div className="grid gap-3 sm:grid-cols-2"><Field label="Email"><input name="email" type="email" maxLength={254} className={field} defaultValue={contact?.email}/></Field><Field label="Phone"><input name="phone" type="tel" inputMode="tel" autoComplete="tel" maxLength={80} className={field} defaultValue={formatPhone(contact?.phone??"")} onChange={e=>{e.currentTarget.value=formatPhone(e.currentTarget.value)}} placeholder="(512) 555-9999"/></Field></div>
   </>}
   {entity==="opportunity"&&<>
    <Field label="Opportunity / prospective project"><input name="title" required maxLength={200} className={field} defaultValue={o?.title}/></Field>
    <Field label="Primary contact"><select name="contactId" key={customerId} className={field} defaultValue={o?.contactId??""}><option value="">Not specified</option>{contacts.map(x=><option value={x.id} key={x.id}>{x.name}{x.archived?" (archived)":""}</option>)}</select></Field>
    <div className="grid gap-3 sm:grid-cols-2"><Field label="Stage"><select name="stage" className={field} defaultValue={o?.stage??"lead"}>{stages.filter(x=>x!=="won").map(s=><option key={s} value={s}>{stageNames[s]}</option>)}</select></Field>
    <Field label="Probability (%)"><input name="probability" type="number" min="0" max="100" step="1" required className={field} defaultValue={o?.probability??10}/></Field>
    <Field label="Potential value (USD)"><input name="amount" inputMode="decimal" pattern="[0-9]{1,12}(\.[0-9]{1,2})?" required className={field} defaultValue={o?.amount??"0.00"}/></Field>
    <Field label="Expected decision date"><input name="expectedClose" type="date" className={field} defaultValue={o?.expectedClose??""}/></Field></div>
    <Field label="Lead source"><input name="source" maxLength={150} className={field} defaultValue={o?.source} placeholder="Referral, website, architect…"/></Field>
    <Field label="Scope and notes"><textarea name="notes" maxLength={2000} rows={4} className={field} defaultValue={o?.notes}/></Field>
    <p className="text-xs text-[#A7C4DC]">Won is recorded automatically when the linked estimate is awarded.</p>
   </>}
   {entity==="activity"&&<>
    <Field label="Activity type"><select value={kind} disabled={!!row} onChange={e=>setKind(e.target.value as Activity["kind"])} className={field}>{(["follow_up","email","call","meeting","note"] as const).map(x=><option value={x} key={x}>{x.replace("_"," ")}</option>)}</select></Field>
    <Field label="Related opportunity (optional)"><select name="opportunityId" key={customerId} disabled={!!row} className={field} defaultValue={a?.opportunityId??""}><option value="">Customer only</option>{opportunities.map(x=><option key={x.id} value={x.id}>{x.title}</option>)}</select></Field>
    <Field label="Subject"><input name="title" required maxLength={200} className={field} defaultValue={a?.title}/></Field>
    <Field label={kind==="follow_up"?"Due date":"Communication date"}><input name="date" required type="date" className={field} defaultValue={a?.date??localDay()}/></Field>
    {kind==="follow_up"&&<Field label="Assign to"><select name="assignedUserId" className={field} defaultValue={a?.assignedUserId??""}><option value="">Unassigned</option>{data.members.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select></Field>}
    <Field label="Notes"><textarea name="notes" maxLength={2000} rows={4} className={field} defaultValue={a?.notes}/></Field>
    {kind!=="follow_up"&&<p className="text-xs text-[#A7C4DC]">This logs a communication. It does not send email or create an external calendar event. Saved communications cannot be overwritten.</p>}
   </>}
   {error&&<p role="alert" className="text-sm text-rose-200">{error}</p>}
   <button type="submit" disabled={busy} className={primary}>{busy?"Saving…":"Save"}</button>
  </form>
 </dialog>;
}

export default function MarketClient({workspaceId,role,initialOpportunity,initialCustomer,initialTab}:{workspaceId:string;role:string;initialOpportunity:string|null;initialCustomer:string|null;initialTab:string|null}){
 const canEdit=(marketRoles as readonly string[]).includes(role);
 const [data,setData]=useState<MarketData|null>(null);
 const [error,setError]=useState("");
 const [notice,setNotice]=useState("");
 const [busy,setBusy]=useState(false);
 const [refresh,setRefresh]=useState(0);
 const [tab,setTab]=useState<Tab>(initialTab&&Object.hasOwn(tabs,initialTab)?initialTab as Tab:"pipeline");
 const [view,setView]=useState<"board"|"table">(initialOpportunity?"table":"board");
 const [customerId,setCustomerId]=useState(initialCustomer??"all");
 const [query,setQuery]=useState("");
 const [stageFilter,setStageFilter]=useState<"all"|Stage>("all");
 const [followupFilter,setFollowupFilter]=useState("open");
 const [editor,setEditor]=useState<EditorState|null>(null);
 const [editorError,setEditorError]=useState("");
 useEffect(()=>{
  const controller=new AbortController();
  fetch("/api/market?"+new URLSearchParams({workspaceId}),{cache:"no-store",credentials:"same-origin",signal:controller.signal})
   .then(async response=>{const body=await response.json();if(!response.ok||body.workspaceId!==workspaceId||!Array.isArray(body.customers))throw Error(body.error??"Market data unavailable.");
    if(!controller.signal.aborted){setData(body);setError("");}})
   .catch(e=>{if(!controller.signal.aborted){setData(null);setError(e.message);}});
  return ()=>controller.abort();
 },[workspaceId,refresh]);
 const customerName=(id:string)=>data?.customers.find(c=>c.id===id)?.name??"Customer";
 const activeCustomers=data?.customers.filter(c=>!c.archived)??[];
 const activeCustomerIds=new Set(activeCustomers.map(c=>c.id));
 const activeOpportunities=(data?.opportunities??[]).filter(o=>!o.archived&&activeCustomerIds.has(o.customerId));
 const activeOpportunityIds=new Set(activeOpportunities.map(o=>o.id));
 const selectedCustomer=activeCustomers.find(c=>c.id===customerId);
 const q=query.trim().toLowerCase();
 const match=(...parts:(string|null|undefined)[])=>parts.some(p=>p?.toLowerCase().includes(q));
 const selected=(id:string)=>customerId==="all"||id===customerId;
 const opportunities=activeOpportunities.filter(o=>selected(o.customerId)&&(stageFilter==="all"||stageFilter===o.stage)&&match(o.title,customerName(o.customerId),o.source,o.notes));
 const today=localDay();
 const summary=data?pipelineMetrics(data,today):null;
 const contacts=(data?.contacts??[]).filter(c=>!c.archived&&activeCustomerIds.has(c.customerId)&&selected(c.customerId)&&match(c.name,c.title,c.email,c.phone,customerName(c.customerId)));
 const activities=(data?.activities??[]).filter(a=>!a.archived&&activeCustomerIds.has(a.customerId)&&(!a.opportunityId||activeOpportunityIds.has(a.opportunityId))&&selected(a.customerId)&&match(a.title,a.notes,customerName(a.customerId),a.assignee));
 const followups=activities.filter(a=>a.kind==="follow_up"&&(followupFilter==="all"||(followupFilter==="complete"?a.completedAt:followupFilter==="due"?!a.completedAt&&a.date<=today:!a.completedAt))).sort((a,b)=>a.date.localeCompare(b.date));
 const communications=activities.filter(a=>a.kind!=="follow_up");
 function open(entity:MarketKind,row?:Row,parent?:string,kind?:Activity["kind"]){setEditorError("");setEditor({entity,row,customerId:parent??selectedCustomer?.id,kind});}
 async function mutate(fields:Record<string,unknown>,fromEditor=false){
  if(busy||!canEdit)return;
  setBusy(true);setNotice("");setEditorError("");setError("");
  try{
   const response=await fetch("/api/market",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({workspaceId,...fields})});
   const body=await response.json();
   if(!response.ok||body.workspaceId!==workspaceId)throw Error(body.error??"Market operation failed.");
   setEditor(null);setNotice(fields.action==="delete"?"Archived record permanently deleted.":"Market record saved.");setRefresh(n=>n+1);
  }catch(e){const message=e instanceof Error?e.message:"Market operation failed.";if(fromEditor)setEditorError(message);else setError(message);}
  finally{setBusy(false);}
 }
 function lifecycle(entity:MarketKind,row:Row,action:"archive"|"restore"|"delete"|"complete"|"reopen"){
  if(action==="delete"&&!window.confirm("Permanently delete this archived record? Related estimates, projects and history cannot be cascade deleted."))return;
  if(action==="archive"&&!window.confirm("Archive this record? Related history will be retained."))return;
  void mutate({entity,id:row.id,revision:row.revision,action,...(action==="delete"?{confirm:"DELETE"}:{})});
 }
 const actions=(entity:MarketKind,row:Row,allowEdit=true)=><div className="flex flex-wrap gap-2">
  {canEdit&&allowEdit&&<button type="button" className={button} disabled={busy} onClick={()=>open(entity,row)}>Edit</button>}
  {canEdit&&<button type="button" className={button} disabled={busy} onClick={()=>lifecycle(entity,row,"archive")}>Archive</button>}
 </div>;
 const quoteLinks=(o:Opportunity)=><div className="flex flex-wrap gap-2">
  {o.estimateId?(o.estimateActive?<Link className={button} href={"/estimate#estimate-"+o.estimateId}>Estimate ↗</Link>:<span className="text-xs text-[#A7C4DC]">Estimate archived</span>):canEdit&&o.stage!=="lost"&&<Link className={button} href={"/estimate?marketOpportunityId="+o.id+"#create-estimate"}>Create estimate ↗</Link>}
  {o.projectId&&(o.projectActive?<Link className={button} href={"/projects/"+o.projectId}>Project ↗</Link>:<span className="text-xs text-[#A7C4DC]">Awarded project archived</span>)}
 </div>;
 const opportunityCard=(o:Opportunity)=><article id={"opportunity-"+o.id} key={o.id} className={"space-y-3 rounded-xl border bg-[#10263E] p-4 "+(initialOpportunity===o.id?"border-[#00D8E8]":"border-[#294A70]")}>
  <div><p className="text-xs text-[#76C7FF]">{customerName(o.customerId)}</p><h3 className="mt-1 break-words font-semibold">{o.title}</h3></div>
  <div className="flex flex-wrap items-center justify-between gap-2"><strong className="text-xl tabular-nums">{money(o.awardPrice??o.amount)}</strong><span className="text-xs text-[#A7C4DC]">{o.stage==="won"?"Accepted quote":o.stage==="lost"?"Lost":o.probability+"% probability"}</span></div>
  <p className="text-xs text-[#A7C4DC]">Expected decision: {formatDay(o.expectedClose)}</p>
  {o.estimateId&&<p className="text-xs text-[#A7C4DC]">{o.estimateTitle} · {o.awardPrice?"Awarded":o.estimateStatus+" · "+money(o.estimatePrice??"0")}</p>}
  {o.notes&&<p className="line-clamp-3 whitespace-pre-wrap text-xs text-[#A7C4DC]">{o.notes}</p>}
  {quoteLinks(o)}{actions("opportunity",o,o.stage!=="won")}
 </article>;
 const archivedRows:{entity:MarketKind;row:Row;name:string}[]=data?[...data.customers.filter(x=>x.archived).map(row=>({entity:"customer" as const,row,name:row.name})),...data.contacts.filter(x=>x.archived).map(row=>({entity:"contact" as const,row,name:row.name})),...data.opportunities.filter(x=>x.archived).map(row=>({entity:"opportunity" as const,row,name:row.title})),...data.activities.filter(x=>x.archived&&x.kind==="follow_up").map(row=>({entity:"activity" as const,row,name:row.title}))]:[];
 return <ModulePage>
  <ModuleHeader module={getModuleDefinition("market")} actions={<div className="flex flex-wrap gap-2"><button type="button" className={button} disabled={busy} onClick={()=>setRefresh(n=>n+1)}>Refresh</button>{canEdit&&<button type="button" id="new-customer" className={primary} disabled={!data||busy} onClick={()=>open("customer")}>+ Customer</button>}</div>}/>
  {notice&&<p role="status" className="rounded-lg border border-emerald-700 bg-emerald-950 p-3 text-sm text-emerald-200">{notice}</p>}
  {error&&<p role="alert" className="rounded-lg border border-rose-800 bg-rose-950 p-3 text-sm text-rose-200">{error}</p>}
  {!data&&!error&&<p role="status" className={muted}>Loading workspace Market records…</p>}
  {data&&summary&&<>
  <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
   {([["Customers",summary.customers,"customers"],["Open opportunities",summary.open,"pipeline"],["Open pipeline",money(summary.value),"pipeline"],["Weighted pipeline",money(summary.weighted),"pipeline"],["Won",summary.won,"pipeline"],["Follow-ups due",summary.followups,"followups"]] as const).map(([label,value,dest])=><button key={label} type="button" className={card+" text-left hover:border-[#00D8E8]"} onClick={()=>{setTab(dest);setStageFilter(label==="Won"?"won":"all");setFollowupFilter(label==="Follow-ups due"?"due":"open");}}><p className="text-xs text-[#A7C4DC]">{label}</p><p className="mt-2 break-words text-xl font-semibold tabular-nums text-[#72E5E9]">{value}</p></button>)}
  </div>
  <nav aria-label="Market sections" className="flex flex-wrap gap-2 border-b border-[#294A70] pb-3">{(Object.keys(tabs) as Tab[]).map(t=><button key={t} type="button" aria-pressed={tab===t} className={button+(tab===t?" bg-[#173B5B] border-[#00D8E8]":"")} onClick={()=>{setTab(t);setQuery("");}}>{tabs[t]}</button>)}</nav>
  <div className="flex flex-wrap items-end gap-3">
   {tab!=="archived"&&<><label className="min-w-[12rem] flex-1 text-xs text-[#A7C4DC]">Customer<select className={field} value={customerId} onChange={e=>setCustomerId(e.target.value)}><option value="all">All customers</option>{activeCustomers.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label><label className="min-w-[12rem] flex-1 text-xs text-[#A7C4DC]">Search<input className={field} value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search records…"/></label></>}
   {canEdit&&tab==="pipeline"&&<button id="new-opportunity" type="button" className={primary} disabled={busy||!activeCustomers.length} onClick={()=>open("opportunity")}>+ Opportunity</button>}
   {canEdit&&tab==="customers"&&<button type="button" className={primary} disabled={busy||!activeCustomers.length} onClick={()=>open("contact")}>+ Contact</button>}
   {canEdit&&tab==="followups"&&<button type="button" className={primary} disabled={busy||!activeCustomers.length} onClick={()=>open("activity",undefined,undefined,"follow_up")}>+ Follow-up</button>}
   {canEdit&&tab==="communications"&&<button type="button" className={primary} disabled={busy||!activeCustomers.length} onClick={()=>open("activity",undefined,undefined,"note")}>+ Log communication</button>}
  </div>
  {tab==="pipeline"&&<section className="space-y-4"><div className="flex flex-wrap items-center gap-3"><label className="text-xs text-[#A7C4DC]">Stage<select className={field} value={stageFilter} onChange={e=>setStageFilter(e.target.value as "all"|Stage)}><option value="all">All stages</option>{stages.map(s=><option key={s} value={s}>{stageNames[s]}</option>)}</select></label><div className="ml-auto flex gap-2"><button type="button" aria-pressed={view==="board"} className={button+(view==="board"?" bg-[#173B5B]":"")} onClick={()=>setView("board")}>Kanban</button><button type="button" aria-pressed={view==="table"} className={button+(view==="table"?" bg-[#173B5B]":"")} onClick={()=>setView("table")}>Table</button></div></div>
   {!activeCustomers.length&&<p className={card+" "+muted}>Create your first customer, then register an opportunity to start the sales pipeline.</p>}
   {view==="board"?<div className="overflow-x-auto pb-3"><div className="flex min-w-max gap-3">{stages.filter(s=>stageFilter==="all"||stageFilter===s).map(s=><div key={s} className="w-[18rem] space-y-3 rounded-xl border border-[#294A70] bg-[#091B30] p-3"><h2 className="flex items-center justify-between border-b border-[#294A70] pb-3 font-semibold" style={{color:stageColor[s]}}>{stageNames[s]} <span className="text-sm">{opportunities.filter(o=>o.stage===s).length}</span></h2>{opportunities.filter(o=>o.stage===s).map(opportunityCard)}{!opportunities.some(o=>o.stage===s)&&<p className="py-6 text-center text-xs text-[#A7C4DC]">No opportunities</p>}</div>)}</div></div>:<div className={card+" overflow-x-auto"}><table className="w-full min-w-[840px] text-left text-sm"><thead className="border-b border-[#416D91] text-[#A7C4DC]"><tr>{["Opportunity","Stage","Value","Probability","Expected decision","Actions"].map(s=><th key={s} scope="col" className="p-3">{s}</th>)}</tr></thead><tbody className="divide-y divide-[#294A70]">{opportunities.map(o=><tr key={o.id} id={"opportunity-"+o.id}><td className="p-3"><p className="font-semibold">{o.title}</p><p className="text-xs text-[#A7C4DC]">{customerName(o.customerId)}</p></td><td className="p-3" style={{color:stageColor[o.stage]}}>{stageNames[o.stage]}</td><td className="p-3 tabular-nums">{money(o.awardPrice??o.amount)}</td><td className="p-3">{o.stage==="won"?"100%":o.stage==="lost"?"—":o.probability+"%"}</td><td className="p-3">{formatDay(o.expectedClose)}</td><td className="space-y-2 p-3">{quoteLinks(o)}{actions("opportunity",o,o.stage!=="won")}</td></tr>)}</tbody></table>{!opportunities.length&&<p className="p-4 text-sm text-[#A7C4DC]">No matching opportunities.</p>}</div>}
   <p className="text-xs text-[#A7C4DC]">Pipeline and weighted values are projections, not booked revenue. Update the stage using Edit; Won is tied to the accepted estimate revision.</p>
  </section>}
  {tab==="customers"&&<div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]"><section className={card}><h2 className="mb-3 text-lg font-semibold">Customers</h2><div className="space-y-3">{activeCustomers.filter(c=>selected(c.id)&&match(c.name,c.email,c.phone,c.address)).map(c=><article className="space-y-3 rounded-lg border border-[#294A70] bg-[#091B30] p-4" key={c.id}><div className="flex items-start justify-between gap-3"><div><button type="button" className="text-left text-lg font-semibold text-[#A5D4FF] hover:underline" onClick={()=>{setCustomerId(c.id);setQuery("");}}>{c.name}</button><p className="text-xs capitalize text-[#A7C4DC]">{c.kind}</p></div><span className="text-xs text-[#A7C4DC]">{activeOpportunities.filter(o=>o.customerId===c.id).length} opportunities</span></div><p className="break-all text-sm">{[c.email,c.phone].filter(Boolean).join(" · ")}</p><p className="whitespace-pre-wrap text-sm text-[#A7C4DC]">{c.address}</p>{c.notes&&<p className="whitespace-pre-wrap text-sm text-[#A7C4DC]">{c.notes}</p>}<div className="flex flex-wrap gap-2"><button className={button} type="button" onClick={()=>{setCustomerId(c.id);setTab("pipeline");setQuery("");}}>Opportunities & projects</button><button className={button} type="button" onClick={()=>{setCustomerId(c.id);setTab("communications");setQuery("");}}>History</button>{canEdit&&<button type="button" className={button} onClick={()=>open("contact",undefined,c.id)}>+ Contact</button>}</div>{actions("customer",c)}</article>)}</div>{!activeCustomers.length&&<p className={muted}>No customers yet.</p>}</section>
   <section className={card}><h2 className="mb-3 text-lg font-semibold">Contacts{selectedCustomer?" · "+selectedCustomer.name:""}</h2><div className="space-y-3">{contacts.map(c=><article key={c.id} className="space-y-2 rounded-lg border border-[#294A70] bg-[#091B30] p-4"><p className="font-semibold">{c.name}</p><p className="text-xs text-[#A7C4DC]">{customerName(c.customerId)}{c.title?" · "+c.title:""}</p><p className="break-all text-sm">{[c.email,c.phone].filter(Boolean).join(" · ")}</p>{actions("contact",c)}</article>)}{!contacts.length&&<p className={muted}>No matching contacts.</p>}</div></section></div>}
  {tab==="followups"&&<section className={card}><div className="mb-4 flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-semibold">Scheduled follow-ups</h2><select aria-label="Follow-up status" className={button+" bg-[#091B30]"} value={followupFilter} onChange={e=>setFollowupFilter(e.target.value)}><option value="open">Open</option><option value="due">Due or overdue</option><option value="complete">Completed</option><option value="all">All</option></select></div><div className="divide-y divide-[#294A70]">{followups.map(a=><article key={a.id} className="flex flex-wrap items-start justify-between gap-3 py-4"><div className="min-w-0 flex-1"><h3 className="font-semibold">{a.title}</h3><p className="text-xs text-[#A7C4DC]">{customerName(a.customerId)}{a.assignee?" · "+a.assignee:" · Unassigned"}</p><p className={"mt-1 text-sm "+(!a.completedAt&&a.date<today?"text-rose-300":"text-[#A7C4DC]")}>{a.completedAt?"Completed":a.date<today?"Overdue":"Due"} · {formatDay(a.date)}</p><p className="whitespace-pre-wrap text-sm text-[#A7C4DC]">{a.notes}</p></div>{canEdit&&<div className="flex flex-wrap gap-2"><button className={button} type="button" disabled={busy} onClick={()=>lifecycle("activity",a,a.completedAt?"reopen":"complete")}>{a.completedAt?"Reopen":"Complete"}</button>{actions("activity",a)}</div>}</article>)}</div>{!followups.length&&<p className={muted}>No matching follow-ups.</p>}</section>}
  {tab==="communications"&&<section className={card}><h2 className="mb-4 text-lg font-semibold">Communication history</h2><div className="divide-y divide-[#294A70]">{communications.map(a=><article key={a.id} className="py-4"><div className="flex flex-wrap justify-between gap-2"><h3 className="font-semibold">{a.title}</h3><span className="text-xs capitalize text-[#A7C4DC]">{a.kind} · {formatDay(a.date)}</span></div><p className="text-xs text-[#A7C4DC]">{customerName(a.customerId)}</p><p className="mt-2 whitespace-pre-wrap text-sm">{a.notes}</p></article>)}</div>{!communications.length&&<p className={muted}>No communications recorded.</p>}<p className="mt-4 text-xs text-[#A7C4DC]">Historical entries are preserved. To correct an entry, add a new note.</p></section>}
  {tab==="archived"&&<section className={card}><h2 className="mb-3 text-lg font-semibold">Archived records</h2><p className={muted}>Archiving a customer hides related active records from the pipeline without deleting them. Restore the customer to access them. Records with related history cannot be permanently deleted.</p><div className="mt-4 divide-y divide-[#294A70]">{archivedRows.map(({entity,row,name})=><div key={row.id} className="flex flex-wrap items-center justify-between gap-3 py-4"><div><p className="font-semibold">{name}</p><p className="text-xs capitalize text-[#A7C4DC]">{entity}</p></div>{canEdit&&<div className="flex gap-2"><button className={button} type="button" disabled={busy} onClick={()=>lifecycle(entity,row,"restore")}>Restore</button>{role==="owner"&&<button className={danger} type="button" disabled={busy} onClick={()=>lifecycle(entity,row,"delete")}>Delete permanently</button>}</div>}</div>)}</div>{!archivedRows.length&&<p className="mt-3 text-sm text-[#A7C4DC]">No archived records.</p>}</section>}
  {editor&&<Editor key={editor.entity+":"+(editor.row?.id??"new")} state={editor} data={data} busy={busy} error={editorError} onClose={()=>setEditor(null)} onSave={fields=>void mutate(fields,true)}/>}
  </>}
 </ModulePage>;
}
