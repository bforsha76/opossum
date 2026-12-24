"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { isoDay, scheduleHealth, type Operations, type DashboardRole, type CalendarRow } from "@/lib/dashboard/operations";

const card="min-w-0 rounded-2xl border border-[#284663] bg-[#10263E] p-5 sm:p-6";
const button="rounded-lg border border-[#416D91] px-3 py-2 text-sm text-[#E8F2FF] hover:bg-[#173B5B] disabled:opacity-40";
const field="min-w-0 rounded-lg border border-[#416D91] bg-[#08182B] px-3 py-2 text-sm text-[#E8F2FF]";
const heading="text-xl font-semibold text-[#E8F2FF]";
const muted="text-sm text-[#A7C4DC]";
const dateText=(day:string)=>new Date(day+"T12:00:00Z").toLocaleDateString(undefined,{month:"short",day:"numeric",timeZone:"UTC"});
const dayString=(date:Date)=>[date.getFullYear(),String(date.getMonth()+1).padStart(2,"0"),String(date.getDate()).padStart(2,"0")].join("-");
const addDays=(day:string,n:number)=>{const t=new Date(day+"T12:00:00Z");t.setUTCDate(t.getUTCDate()+n);return t.toISOString().slice(0,10);};
const startOfWeek=(day:string)=>addDays(day,-(new Date(day+"T12:00:00Z").getUTCDay()+6)%7);
const monthRange=(day:string)=>{
  const first=day.slice(0,7)+"-01";
  return {start:startOfWeek(first),end:addDays(startOfWeek(first),41)};
};
const money=(value:string|null)=>value===null?"Not set":Number(value).toLocaleString("en-US",{style:"currency",currency:"USD",maximumFractionDigits:0});
const clean=(text:string)=>text.replaceAll("_"," ");

type View="month"|"week"|"day"|"agenda";
type Snapshot={key:string;data:Operations|null;error:string;updated:number};

export function useCoreOperations(workspaceId:string){
  const [today,setToday]=useState("");
  const [anchor,setAnchor]=useState("");
  const [view,setView]=useState<View>("month");
  const [version,setVersion]=useState(0);
  const [snapshot,setSnapshot]=useState<Snapshot|null>(null);
  useEffect(()=>{
    const init=requestAnimationFrame(()=>{const d=dayString(new Date());setToday(d);setAnchor(d);});
    const timer=window.setInterval(()=>setToday(dayString(new Date())),30000);
    return ()=>{cancelAnimationFrame(init);clearInterval(timer);};
  },[]);
  const range=anchor?monthRange(anchor):{start:"",end:""};
  const start=view==="month"?range.start:view==="week"?startOfWeek(anchor||"2000-01-01"):anchor;
  const end=view==="month"?range.end:view==="week"?addDays(start,6):view==="day"?anchor:anchor?addDays(anchor,29):"";
  const key=[workspaceId,today,start,end,version].join(":");
  useEffect(()=>{
    if(!today||!start||!end)return;
    let controller:AbortController|null=null;
    let disposed=false;
    const refresh=async()=>{
      controller?.abort();
      const current=new AbortController();controller=current;
      try{
        const params=new URLSearchParams({workspaceId,today,start,end});
        const response=await fetch("/api/dashboard/operations?"+params,{cache:"no-store",credentials:"same-origin",signal:current.signal});
        const body=await response.json();
        if(!response.ok||body.workspaceId!==workspaceId||!body.metrics||!Array.isArray(body.actions)||!Array.isArray(body.events)||!Array.isArray(body.portfolio))
          throw Error(body.error??"Unexpected CORE response.");
        if(!disposed&&!current.signal.aborted)setSnapshot({key,data:body,error:"",updated:Date.now()});
      }catch(e){
        if(!disposed&&!current.signal.aborted)setSnapshot({key,data:null,error:e instanceof Error?e.message:"CORE unavailable.",updated:0});
      }
    };
    void refresh();
    const timer=window.setInterval(()=>{if(!document.hidden)void refresh();},60000);
    return ()=>{disposed=true;clearInterval(timer);controller?.abort();};
  },[workspaceId,today,start,end,key]);
  const current=snapshot?.key===key?snapshot:null;
  return {today,anchor,setAnchor,view,setView,start,end,data:current?.data??null,error:current?.error??"",loading:!current,updated:current?.updated??0,refresh:()=>setVersion(v=>v+1)};
}
type Model=ReturnType<typeof useCoreOperations>;
function State({model,children}:{model:Model;children:React.ReactNode}){
  if(model.loading)return <p role="status" className={muted}>Loading workspace records…</p>;
  if(model.error||!model.data)return <p role="alert" className="text-sm text-rose-200">{model.error||"Data unavailable."}</p>;
  return children;
}
const metrics=[
  ["Market customers","marketCustomers","/market?tab=customers","#00D8E8"],["Open opportunities","openOpportunities","/market","#00D8E8"],
  ["Open sales pipeline","pipelineValue","/market","#00D8E8"],["Follow-ups due","dueFollowups","/market?tab=followups","#00D8E8"],
  ["Active projects","activeProjects","/projects","#60A5FA"],["Overdue projects","overdueProjects","/projects","#F0A38C"],
  ["Open tasks","openTasks","/projects","#B49AFF"],["Overdue tasks","overdueTasks","/projects","#F0A38C"],
  ["Unawarded estimates","openEstimates","/estimate","#56D6C6"],["Awarded estimates","awardedEstimates","/estimate","#56D6C6"],
  ["Inventory items","inventoryItems","/inventory","#F2B86B"],["Below reorder level","lowStock","/inventory","#F2B86B"],
  ["Outstanding orders","outstandingOrders","/suppliers","#E6D58A"],["Overdue deliveries","overdueOrders","/suppliers","#E6D58A"],
  ["Submitted change orders","approvalChanges","/estimate","#60A5FA"],["Employees clocked in","clockedIn","/people/time","#E87979"],
] as const;
export function BusinessKpis({model}:{model:Model}){
  return <section id="business-overview" className={card}>
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><h2 className={heading}>Business overview</h2>
      <div className="flex flex-wrap items-center gap-3">{model.updated>0&&<span className="text-xs text-[#A7C4DC]">Updated {new Date(model.updated).toLocaleTimeString([], {hour:"2-digit",minute:"2-digit"})}</span>}<button className={button} type="button" onClick={model.refresh}>Refresh</button></div>
    </div>
    <State model={model}>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 xl:grid-cols-6">
      {metrics.filter(([,key])=>model.data?.metrics[key]!==null).map(([label,key,href,color])=><Link key={key} href={href} className="rounded-xl border border-[#294A70] bg-[#091B30] p-3 hover:border-[#76C7FF]" style={{borderTopColor:color}}>
        <p className="text-xs text-[#A7C4DC]">{label}</p><p className="mt-2 text-2xl font-semibold tabular-nums" style={{color}}>{key==="pipelineValue"&&typeof model.data?.metrics[key]==="number"?model.data.metrics[key].toLocaleString("en-US",{style:"currency",currency:"USD",maximumFractionDigits:0}):model.data?.metrics[key]?.toLocaleString()??"—"}</p>
      </Link>)}</div>
      <p className="mt-3 text-xs text-[#A7C4DC]">Finance and drawing approval KPIs are not connected. Stock thresholds use recorded on-hand quantities, not projected job shortages.</p>
    </State>
  </section>;
}
export function ActionCenter({model}:{model:Model}){
  const [priority,setPriority]=useState("all");
  const [module,setModule]=useState("all");
  const [project,setProject]=useState("all");
  const [assignee,setAssignee]=useState("all");
  const [due,setDue]=useState("all");
  const rows=model.data?.actions??[];
  const projects=[...new Set(rows.flatMap(r=>r.project?[r.project]:[]))].sort();
  const people=[...new Set(rows.flatMap(r=>r.assignee?[r.assignee]:[]))].sort();
  const shown=rows.filter(r=>(priority==="all"||r.priority===priority)&&(module==="all"||r.module===module)&&(project==="all"||r.project===project)&&(assignee==="all"||(assignee==="unassigned"?r.assignee===null:r.assignee===assignee))&&(due==="all"||(due==="overdue"?!!r.date&&r.date<model.today:due==="week"?!!r.date&&r.date>=model.today&&r.date<=addDays(model.today||"2000-01-01",7):!r.date)));
  return <section id="action-center" className={card}>
    <div className="mb-4 flex items-center justify-between gap-3"><h2 className={heading}>Action Center</h2>{model.data&&<span className={muted}>{model.data.actionCount} items</span>}</div>
    <State model={model}>
      <div className="mb-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
        <label className="space-y-1 text-xs text-[#A7C4DC]">Priority<select value={priority} onChange={e=>setPriority(e.target.value)} className={field+" block w-full"}><option value="all">All priorities</option><option value="urgent">Urgent</option><option value="high">High</option><option value="normal">Normal</option></select></label>
        <label className="space-y-1 text-xs text-[#A7C4DC]">Module<select value={module} onChange={e=>setModule(e.target.value)} className={field+" block w-full"}><option value="all">All modules</option><option>Projects</option><option>Supply Chain</option><option>Market</option></select></label>
        <label className="space-y-1 text-xs text-[#A7C4DC]">Project<select value={project} onChange={e=>setProject(e.target.value)} className={field+" block w-full"}><option value="all">All projects</option>{projects.map(p=><option key={p}>{p}</option>)}</select></label>
        <label className="space-y-1 text-xs text-[#A7C4DC]">Assigned to<select value={assignee} onChange={e=>setAssignee(e.target.value)} className={field+" block w-full"}><option value="all">Anyone</option><option value="unassigned">Unassigned</option>{people.map(p=><option key={p}>{p}</option>)}</select></label>
        <label className="space-y-1 text-xs text-[#A7C4DC]">Due date<select value={due} onChange={e=>setDue(e.target.value)} className={field+" block w-full"}><option value="all">Any date</option><option value="overdue">Overdue</option><option value="week">Next 7 days</option><option value="none">No date</option></select></label>
      </div>
      {model.data&&model.data.actionCount>rows.length&&<p className="mb-3 text-sm text-amber-200">Showing the first {rows.length} prioritized items. Filters apply to these items; open modules for the full records.</p>}
      {shown.length===0?<p className={muted}>No items match these filters.</p>:<ul className="max-h-[30rem] divide-y divide-[#284663] overflow-auto">{shown.map(a=><li key={a.id}><Link href={a.href} className="grid gap-2 rounded-lg px-2 py-3 hover:bg-[#173B5B] sm:grid-cols-[6rem_minmax(0,1fr)_8rem] sm:items-center">
        <span className={"text-xs font-semibold capitalize "+(a.priority==="urgent"?"text-rose-300":a.priority==="high"?"text-amber-200":"text-[#A7C4DC]")}>{a.priority}</span>
        <div className="min-w-0"><p className="break-words text-sm font-semibold">{a.title}</p><p className="mt-1 text-xs text-[#A7C4DC]">{a.detail}{a.assignee?" · "+a.assignee:""} · {a.module}</p></div>
        <span className="text-xs text-[#A7C4DC] sm:text-right">{a.date?dateText(a.date):"No due date"} ↗</span>
      </Link></li>)}</ul>}
    </State>
  </section>;
}
export function ProjectPortfolio({model}:{model:Model}){
  const rows=model.data?.portfolio??[];
  return <section className={card} id="project-portfolio">
    <header className="mb-4 flex flex-wrap items-center justify-between gap-3"><h2 className={heading}>Project portfolio</h2><Link href="/projects" className={button}>All projects →</Link></header>
    <State model={model}>
      {rows.length===0?<p className={muted}>No open projects in this workspace.</p>:<div className="overflow-x-auto"><table className="w-full min-w-[680px] text-left text-sm">
      <thead className="text-xs text-[#A7C4DC]"><tr>{["Project","Project value","Task completion","Due date","Schedule health"].map(h=><th scope="col" key={h} className="border-b border-[#284663] p-3 font-medium">{h}</th>)}</tr></thead>
      <tbody className="divide-y divide-[#284663]">{rows.map(p=>{
        const health=scheduleHealth(p,model.today,addDays(model.today,7));
        const percent=p.tasks?Math.round(p.completed/p.tasks*100):null;
        return <tr key={p.id}><td className="p-3"><Link href={"/projects/"+p.id} className="font-semibold text-[#A5D4FF] hover:underline">{p.name}</Link><p className="mt-1 text-xs capitalize text-[#A7C4DC]">{p.reference} · {clean(p.stage??p.status)}</p></td><td className="p-3 tabular-nums">{money(p.value)}</td>
          <td className="p-3">{percent===null?<span className={muted}>No tasks</span>:<><div className="flex items-center gap-2"><progress className="w-24 accent-[#56D6C6]" value={p.completed} max={p.tasks} aria-label={p.name+" task completion"}/><span>{percent}%</span></div><p className="text-xs text-[#A7C4DC]">{p.completed} of {p.tasks} tasks</p></>}</td>
          <td className="p-3 whitespace-nowrap">{p.due?dateText(p.due):"Not set"}</td><td className={"p-3 whitespace-nowrap "+(health==="Overdue"?"text-rose-300":health==="Due soon"||health==="On hold"?"text-amber-200":health==="On schedule"?"text-emerald-300":"text-[#A7C4DC]")}>{health}</td></tr>;
      })}</tbody></table></div>}
      {model.data&&model.data.portfolioCount>rows.length&&<p className="mt-2 text-xs text-amber-200">Showing {rows.length} of {model.data.portfolioCount} open projects.</p>}
      <p className="mt-3 text-xs text-[#A7C4DC]">Task completion is not physical production progress. Schedule health is based on recorded project dates and hold status.</p>
    </State>
  </section>;
}
const eventClass=(e:CalendarRow)=>e.module==="Supply Chain"?"border-[#E6D58A] text-[#F4DAA0]":e.module==="Market"?"border-[#00D8E8] text-[#72E5E9]":"border-[#60A5FA] text-[#B9DFFF]";
export function BusinessCalendar({model}:{model:Model}){
  const [category,setCategory]=useState("all");
  const {anchor,view,setAnchor,setView,start,end,today}=model;
  const events=(model.data?.events??[]).filter(e=>category==="all"||category===e.module);
  const days=start&&end?Array.from({length:Math.round((Date.parse(end)-Date.parse(start))/86400000)+1},(_,i)=>addDays(start,i)):[];
  const monthTitle=anchor?new Date(anchor+"T12:00:00Z").toLocaleDateString(undefined,{month:"long",year:"numeric",timeZone:"UTC"}):"Calendar";
  function step(n:number){
    if(!anchor)return;
    if(view==="month"){const d=new Date(anchor.slice(0,7)+"-01T12:00:00Z");d.setUTCMonth(d.getUTCMonth()+n);const next=d.toISOString().slice(0,10);if(next>="1900-01-01"&&next<="2099-12-31")setAnchor(next);}
    else {const next=addDays(anchor,n*(view==="week"?7:view==="agenda"?30:1));if(next>="1900-01-01"&&next<="2099-12-31")setAnchor(next);}
  }
  return <section id="business-calendar" className={card}>
    <header className="mb-4 flex flex-wrap items-center justify-between gap-3"><h2 className={heading}>Business calendar</h2><div className="flex flex-wrap gap-2">{(["day","week","month","agenda"] as const).map(v=><button type="button" className={button+" capitalize "+(view===v?"bg-[#235075]":"")} aria-pressed={view===v} onClick={()=>setView(v)} key={v}>{v}</button>)}</div></header>
    <div className="mb-4 flex flex-wrap items-center gap-2">
      <button type="button" className={button} aria-label="Previous period" onClick={()=>step(-1)}>‹</button>
      <button type="button" className={button} onClick={()=>setAnchor(today)} disabled={!today}>Today</button>
      <button type="button" className={button} aria-label="Next period" onClick={()=>step(1)}>›</button>
      <label className="sr-only" htmlFor="core-calendar-date">Calendar date</label><input id="core-calendar-date" type="date" min="1900-01-01" max="2099-12-31" className={field} value={anchor} onChange={e=>{const d=e.target.value;if(isoDay(d)&&d>="1900-01-01"&&d<="2099-12-31")setAnchor(d);}}/>
      <span className="font-semibold">{view==="month"?monthTitle:start&&end?(start===end?dateText(start):dateText(start)+" – "+dateText(end)):""}</span>
      <label className="ml-auto text-xs text-[#A7C4DC]">Module <select value={category} onChange={e=>setCategory(e.target.value)} className={field}><option value="all">All modules</option><option>Projects</option><option>Supply Chain</option><option>Market</option></select></label>
    </div>
    <State model={model}>
      {model.data&&model.data.eventCount>(model.data.events.length)&&<p className="mb-3 text-sm text-amber-200">Showing the first {model.data.events.length} of {model.data.eventCount} scheduled records. Narrow the date range for more detail.</p>}
      {view==="month"||view==="week"?<div className="overflow-x-auto"><div className="grid min-w-[630px] grid-cols-7 gap-px overflow-hidden rounded-xl border border-[#294A70] bg-[#294A70]">
        {["Mon","Tue","Wed","Thu","Fri","Sat","Sun"].map(d=><div key={d} className="bg-[#091B30] p-2 text-center text-xs text-[#A7C4DC]">{d}</div>)}
        {days.map(d=>{const dayEvents=events.filter(e=>e.date===d);return <div key={d} className={"min-h-24 min-w-0 space-y-1 bg-[#091B30] p-2 "+(d===today?"ring-1 ring-inset ring-[#56D6C6]":"")}>
          <button type="button" onClick={()=>{setAnchor(d);setView("day")}} className={"rounded px-1 text-xs hover:bg-[#294A70] "+(d.slice(0,7)!==anchor.slice(0,7)?"text-[#728DA8]":"text-[#E8F2FF]")}>{Number(d.slice(-2))}</button>
          {dayEvents.slice(0,3).map(e=><Link href={e.href} key={e.id} title={e.kind+": "+e.title} className={"block truncate border-l-2 bg-[#142E49] px-1 py-1 text-xs "+eventClass(e)}>{e.title}</Link>)}
          {dayEvents.length>3&&<button type="button" onClick={()=>{setAnchor(d);setView("day")}} className="text-xs text-[#76C7FF]">+{dayEvents.length-3} more</button>}
        </div>})}
      </div></div>:events.length===0?<p className={muted}>No scheduled events in this period.</p>:<ul className="max-h-[32rem] divide-y divide-[#284663] overflow-auto">{events.map(e=><li key={e.id}><Link href={e.href} className="flex flex-wrap items-center gap-3 rounded-lg p-3 hover:bg-[#173B5B]"><time className="w-20 text-xs text-[#A7C4DC]" dateTime={e.date}>{dateText(e.date)}</time><div className={"min-w-0 border-l-2 pl-3 "+eventClass(e)}><p className="text-sm font-semibold">{e.title}</p><p className="text-xs">{e.kind} · {e.module}</p></div></Link></li>)}</ul>}
      <p className="mt-3 text-xs text-[#A7C4DC]">Includes project starts/deadlines, open tasks, milestones, expected purchase order deliveries, customer follow-ups and sales decisions. Other scheduling sources are not connected yet.</p>
    </State>
  </section>;
}
export function QuickActions({role}:{role:DashboardRole}){
  const admin=role==="owner"||role==="admin";
  const links=[...(admin?[["New project","/projects?action=new-project"],["New task","/projects?action=new-task"],["Register material","/inventory/register"],["New knowledge record","/knowledge#create-knowledge"],["New supplier","/suppliers#create-supplier"],["New purchase order","/suppliers#create-purchase-order"]]:[]),...((admin||role==="manager")?[["New estimate","/estimate#create-estimate"],["New customer","/market#new-customer"],["New opportunity","/market#new-opportunity"]]:[]),...(role!=="viewer"?[["Open time clock","/people/time"]]:[])];
  return <section className={card}><h2 className={heading}>Quick actions</h2>
    {links.length?<div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">{links.map(([label,href])=><Link key={href} href={href} className={button+" bg-[#091B30]"}>{label} ↗</Link>)}</div>:<p className={"mt-3 "+muted}>Your viewer role does not permit creating records.</p>}
  </section>;
}
