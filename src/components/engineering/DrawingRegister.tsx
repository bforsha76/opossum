"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { DrawingCommand, DrawingEvent, DrawingMetadata, DrawingOperation, DrawingSummary } from "@/lib/engineering/drawingRegister";

const button = "inline-flex items-center rounded-lg border border-[#426584] px-3 py-2 text-sm font-semibold text-[#A5D8FF] hover:bg-[#234564] disabled:cursor-not-allowed disabled:opacity-50";
const primary = button + " bg-[#1D4ED8] text-white hover:bg-[#2563EB]";
const field = "mt-1 w-full min-w-0 rounded-lg border border-[#426584] bg-[#08182B] px-3 py-2 text-sm text-[#E8F2FF] disabled:opacity-60";
const panel = "min-w-0 rounded-xl border border-[#34516D] bg-[#102942] p-4";
const labels: [keyof DrawingMetadata, string][] = [
  ["title", "Drawing title"], ["discipline", "Discipline"], ["application", "Source application"],
  ["units", "Drawing units"], ["fileRef", "Opaque file reference"], ["fileVersion", "File version"], ["sha256", "SHA-256 digest"],
];
const emptyMetadata: DrawingMetadata = {title:"",discipline:"",application:"",units:"",fileRef:"",fileVersion:"",sha256:""};
const actionNames: Record<DrawingOperation,string> = {register:"Register drawing",revise:"Create revision",archive:"Archive drawing",restore:"Restore drawing"};
const eventNames: Record<DrawingOperation,string> = {register:"Registered",revise:"Revised",archive:"Archived",restore:"Restored"};
type RegisterPage = {workspaceId:string;projectId:string;canWrite:boolean;drawings:DrawingSummary[];nextCursor:string|null};
type HistoryPage = {workspaceId:string;projectId:string;canWrite:boolean;drawing:DrawingSummary;events:DrawingEvent[];nextCursor:string|null};
type Draft = {operation:DrawingOperation;drawing:DrawingSummary|null;drawingNumber:string;metadata:DrawingMetadata;reason:string};
class RequestError extends Error { constructor(message:string, readonly status:number){super(message);} }

function Snapshot({metadata}:{metadata:DrawingMetadata}) {
  return <dl className="grid min-w-0 gap-x-4 gap-y-2 text-sm sm:grid-cols-2">
    {labels.map(([key,label])=><div key={key} className={key==="sha256"||key==="fileRef"?"min-w-0 sm:col-span-2":"min-w-0"}>
      <dt className="text-xs text-[#A9C3D9]">{label}</dt>
      <dd className={"mt-0.5 break-words "+(key==="sha256"?"font-mono text-xs [overflow-wrap:anywhere]":"[overflow-wrap:anywhere]")}>{metadata[key]}</dd>
    </div>)}
  </dl>;
}
function recorded(value:string) { const date=new Date(value);return Number.isNaN(date.getTime())?value:date.toLocaleString(); }
function merge<T>(old:T[],next:T[],key:(item:T)=>string) { return [...new Map([...old,...next].map(item=>[key(item),item])).values()]; }

export default function DrawingRegister({workspaceId,projectId,projectName}:{workspaceId:string;projectId:string;projectName:string}) {
  const dialog=useRef<HTMLDialogElement>(null);
  const titleId=useId();
  const historySection=useRef<HTMLElement>(null);
  const formSection=useRef<HTMLFormElement>(null);
  const locked=useRef(false);
  const [busy,setBusy]=useState(false);
  const [register,setRegister]=useState<RegisterPage|null>(null);
  const [history,setHistory]=useState<HistoryPage|null>(null);
  const [draft,setDraft]=useState<Draft|null>(null);
  const [pending,setPending]=useState<DrawingCommand|null>(null);
  const [blocked,setBlocked]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [filter,setFilter]=useState<"all"|"active"|"archived">("all");
  const selectedId=history?.drawing.drawingId;
  const draftOperation=draft?.operation;
  useEffect(()=>{if(selectedId)historySection.current?.scrollIntoView({block:"start"});},[selectedId]);
  useEffect(()=>{if(draftOperation)formSection.current?.scrollIntoView({block:"start"});},[draftOperation]);
  const endpoint="/api/engineering/drawings";
  const canWrite=Boolean(register?.canWrite && (!history||history.canWrite) && !blocked);

  function begin(){if(locked.current)return false;locked.current=true;setBusy(true);setError("");return true;}
  function end(){locked.current=false;setBusy(false);}
  function report(e:unknown){
    setError(e instanceof Error?e.message:"Unable to access drawing records.");
    if(e instanceof RequestError && [401,403,404].includes(e.status)){
      setRegister(null);setHistory(null);setDraft(null);setPending(null);setBlocked(true);
    }
  }
  function scope(data:{workspaceId:string;projectId:string}){
    if(data.workspaceId!==workspaceId||data.projectId!==projectId)throw new RequestError("Workspace or project changed. Reopen the register.",403);
  }
  async function get(extra:Record<string,string>={}){
    const res=await fetch(endpoint+"?"+new URLSearchParams({workspaceId,projectId,...extra}),{cache:"no-store"});
    const data=await res.json();
    if(!res.ok)throw new RequestError(res.status===503?"Drawing register is not enabled on this database yet.":data?.error||"Unable to load drawing records.",res.status);
    scope(data);
    return data;
  }
  async function list(after?:string){
    const next: RegisterPage=await get(after?{after}:{});
    if(!Array.isArray(next.drawings)||typeof next.canWrite!=="boolean")throw Error("Invalid drawing register response.");
    setRegister(old=>after&&old?{...next,drawings:merge(old.drawings,next.drawings,d=>d.drawingId)}:next);
    return next;
  }
  async function detail(id:string,before?:string){
    const next: HistoryPage=await get({drawingId:id,...(before?{before}:{})});
    if(next.drawing?.drawingId!==id||!Array.isArray(next.events)||typeof next.canWrite!=="boolean")throw Error("Invalid drawing history response.");
    // If a new event appeared during pagination, start at the new head rather
    // than presenting a mixed version of the timeline.
    if(before&&history&&next.drawing.eventNo!==history.drawing.eventNo){
      const head:HistoryPage=await get({drawingId:id});
      if(head.drawing?.drawingId!==id||!Array.isArray(head.events))throw Error("Invalid drawing history response.");
      setHistory(head);setNotice("Drawing changed while loading history. Showing the latest events.");return;
    }
    setHistory(old=>before&&old?{...next,events:merge(old.events,next.events,e=>e.eventId)}:next);
  }
  async function refresh(open=false){
    if(!begin())return;
    const id=open?null:history?.drawing.drawingId;
    setDraft(null);setPending(null);setBlocked(false);setNotice("");setRegister(null);setHistory(null);
    if(open){setFilter("all");dialog.current?.showModal();}
    try{await list();if(id)await detail(id);}
    catch(e){report(e);}
    finally{end();}
  }
  async function loadMore(){
    if(!register?.nextCursor||!begin())return;
    try{await list(register.nextCursor);}
    catch(e){report(e);}
    finally{end();}
  }
  async function view(id:string,before?:string){
    if(!begin())return;
    if(!before){setHistory(null);setNotice("");}
    try{await detail(id,before);}
    catch(e){report(e);}
    finally{end();}
  }
  function discard(){
    return !pending&&!draft || window.confirm(pending
      ?"A request may already have been saved. Leave this form and verify the latest drawing history before creating another request?"
      :"Discard unsaved drawing changes?");
  }
  function close(){
    if(locked.current||!discard())return;
    setDraft(null);setPending(null);setRegister(null);setHistory(null);setBlocked(false);setError("");setNotice("");
    dialog.current?.close();
  }
  function start(operation:DrawingOperation,drawing:DrawingSummary|null=null){
    if(busy||!canWrite||draft||pending)return;
    setError("");setNotice("");
    setDraft({operation,drawing,drawingNumber:drawing?.drawingNumber??"",metadata:{...(drawing?.metadata??emptyMetadata)},reason:""});
  }
  async function save(command:DrawingCommand){
    if(!begin())return;
    setPending(command);setNotice("");
    try{
      const res=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(command)});
      const data=await res.json();
      if(!res.ok)throw new RequestError(data?.error||"Unable to save drawing operation.",res.status);
      scope(data);
      if(data.event?.drawingId!==command.drawingId||data.event?.operation!==command.operation||typeof data.replayed!=="boolean")throw Error("Could not verify the save response.");
      setDraft(null);setPending(null);setHistory(null);setRegister(null);
      setNotice(data.replayed?"Original request confirmed. No duplicate revision created.":"Drawing history saved.");
      try{await list();await detail(command.drawingId);}
      catch(e){setBlocked(true);report(e);setError("Drawing saved, but current records could not be reloaded. Refresh before editing.");}
    }catch(e){
      if(e instanceof RequestError && e.status>=400 && e.status<500){
        setPending(null);
        if([409,401,403,404].includes(e.status))setBlocked(true);
        report(e);
        if(e.status===409)setError("Drawing or project changed. Refresh and review the latest record before starting another operation.");
      }else{
        setError("Save outcome could not be confirmed. Retry the same request, or refresh and inspect history before creating another operation.");
      }
    }finally{end();}
  }
  function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!draft||pending||!canWrite||locked.current)return;
    try{
      const drawingNumber=draft.drawingNumber.trim().toUpperCase();
      if(!/^[A-Z0-9][A-Z0-9._/-]{0,63}$/.test(drawingNumber))throw Error("Enter a valid drawing number.");
      const reason=draft.reason.trim();
      if(!reason)throw Error("Enter a reason.");
      const revision=draft.operation==="register"||draft.operation==="revise";
      const metadata=revision?{...draft.metadata}:null;
      if(metadata){
        for(const [key,label] of labels){metadata[key]=metadata[key].trim();if(!metadata[key])throw Error("Enter "+label+".");}
        if(!/^[a-fA-F0-9]{64}$/.test(metadata.sha256))throw Error("Enter a 64-character hexadecimal SHA-256 digest.");
        metadata.sha256=metadata.sha256.toLowerCase();
      }
      if(!globalThis.crypto?.randomUUID)throw Error("Drawing edits require HTTPS or a secure local connection.");
      void save({workspaceId,projectId,drawingId:draft.drawing?.drawingId??crypto.randomUUID(),requestId:crypto.randomUUID(),
        operation:draft.operation,drawingNumber,expectedEventNo:draft.drawing?.eventNo??0,expectedRevisionNo:draft.drawing?.revisionNo??0,metadata,reason});
    }catch(e){report(e);}
  }
  const rows=register?.drawings.filter(d=>filter==="all"||(filter==="archived"?d.archived:!d.archived))??[];

  return <>
    <button className={button} type="button" onClick={()=>void refresh(true)}>Drawing register</button>
    <dialog ref={dialog} aria-labelledby={titleId} onCancel={e=>{e.preventDefault();close();}}
      className="fixed inset-0 m-auto max-h-[92dvh] w-[min(1000px,95vw)] overflow-auto rounded-2xl border border-[#315474] bg-[#0C2036] text-[#EAF4FF] backdrop:bg-black/70">
      <header className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 border-b border-[#315474] bg-[#102941] p-4 sm:p-5">
        <div className="min-w-0"><h2 id={titleId} className="text-xl font-bold">Drawing register</h2><p className="break-words text-sm text-[#B9D1E6]">{projectName}</p></div>
        <button type="button" className={button} disabled={busy} onClick={close}>Close register</button>
      </header>
      <div className="space-y-4 p-4 sm:p-5">
        <p className="text-sm text-[#B9D1E6]">Draft technical records only. File references and digests are supplied metadata, not verified files or release approvals.</p>
        {error&&<p role="alert" className="rounded-lg border border-[#805561] bg-[#3C2639] p-3 text-sm text-[#FFD0C8]">{error}</p>}
        {notice&&<p role="status" className="text-sm text-[#A9DFC9]">{notice}</p>}
        {busy&&<p role="status" className="text-sm text-[#A5D8FF]">Working…</p>}
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={button} disabled={busy} onClick={()=>{if(discard())void refresh();}}>Refresh register</button>
          {register&&(!canWrite?<p className="text-sm text-[#FFDA95]">Read-only until permissions and project state allow edits.</p>:
            <button type="button" className={primary} disabled={busy||!!draft||!!pending} onClick={()=>start("register")}>Register drawing</button>)}
        </div>
        {draft&&<form ref={formSection} onSubmit={submit} className={panel+" scroll-mt-32 space-y-4"} aria-label={actionNames[draft.operation]}>
          <h3 className="text-lg font-semibold">{actionNames[draft.operation]}{draft.drawing?" · "+draft.drawing.drawingNumber:""}</h3>
          {(draft.operation==="archive"||draft.operation==="restore")&&<p className="text-sm text-[#B9D1E6]">This changes the drawing lifecycle only. Revision {draft.drawing?.revisionNo} and its history are preserved.</p>}
          <fieldset disabled={busy||!!pending||blocked} className="grid gap-3 sm:grid-cols-2">
            {draft.operation==="register"&&<label className="text-sm sm:col-span-2">Drawing number<input required maxLength={64} value={draft.drawingNumber} onChange={e=>setDraft({...draft,drawingNumber:e.target.value})} className={field}/></label>}
            {(draft.operation==="register"||draft.operation==="revise")&&labels.map(([key,label])=><label key={key} className={"min-w-0 text-sm "+(key==="fileRef"||key==="sha256"?"sm:col-span-2":"")}>
              {label}<input required maxLength={key==="sha256"?64:512} spellCheck={key!=="sha256"&&key!=="fileRef"} value={draft.metadata[key]}
                onChange={e=>setDraft({...draft,metadata:{...draft.metadata,[key]:e.target.value}})} className={field}/>
            </label>)}
            <label className="text-sm sm:col-span-2">Reason<textarea required maxLength={500} rows={3} value={draft.reason} onChange={e=>setDraft({...draft,reason:e.target.value})} className={field}/></label>
          </fieldset>
          <div className="flex flex-wrap gap-2">
            {pending?<button type="button" className={primary} disabled={busy} onClick={()=>void save(pending)}>Retry same request</button>:
              <button type="submit" className={primary} disabled={busy||blocked||!canWrite}>Save {draft.operation==="register"?"drawing":draft.operation==="revise"?"revision":draft.operation}</button>}
            <button type="button" className={button} disabled={busy} onClick={()=>{if(discard()){if(pending||blocked)void refresh();else {setDraft(null);setError("");}}}}>Cancel operation</button>
          </div>
        </form>}
        {register&&<section aria-label="Current drawing register" className={panel+" space-y-3"}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold">Drawings <span className="text-sm font-normal text-[#A9C3D9]">· {register.drawings.length} loaded</span></h3>
            <label className="flex items-center gap-2 text-sm">Status<select className={field+" mt-0 w-auto"} value={filter} onChange={e=>setFilter(e.target.value as typeof filter)}>
              <option value="all">All drawings</option><option value="active">Active</option><option value="archived">Archived</option>
            </select></label>
          </div>
          {rows.length===0&&<p className="text-sm text-[#B9D1E6]">{register.drawings.length?"No loaded drawings match this filter.":"No drawings registered for this project."}</p>}
          {rows.length>0&&<div className="overflow-x-auto"><table className="w-full min-w-[500px] border-collapse text-left text-sm">
            <thead className="text-xs text-[#A9C3D9]"><tr>{["Drawing","Title","Revision","Status","History"].map(h=><th key={h} scope="col" className="p-2">{h}</th>)}</tr></thead>
            <tbody>{rows.map(d=><tr key={d.drawingId} className="border-t border-[#34516D]">
              <td className="break-all p-2 font-semibold">{d.drawingNumber}</td><td className="max-w-[250px] break-words p-2">{d.metadata.title}</td>
              <td className="p-2">{d.revisionNo}</td><td className={"p-2 "+(d.archived?"text-[#FFDA95]":"text-[#A9DFC9]")}>{d.archived?"Archived":"Active"}</td>
              <td className="p-2"><button type="button" className={button} disabled={busy||!!draft||!!pending} onClick={()=>void view(d.drawingId)} aria-label={"View history "+d.drawingNumber}>View</button></td>
            </tr>)}</tbody>
          </table></div>}
          {register.nextCursor&&<button type="button" className={button} disabled={busy||!!draft} onClick={()=>void loadMore()}>Load more drawings</button>}
        </section>}
        {history&&<section ref={historySection} aria-label="Drawing revision history" className={panel+" scroll-mt-32 space-y-4"}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0"><h3 className="break-words text-lg font-semibold">{history.drawing.drawingNumber} · {history.drawing.metadata.title}</h3><p className="mt-1 text-sm text-[#B9D1E6]">Revision {history.drawing.revisionNo} · Event {history.drawing.eventNo} · {history.drawing.archived?"Archived":"Active"} · {recorded(history.drawing.revisionAt)}</p></div>
            <div className="flex flex-wrap gap-2">{canWrite&&<>
              {!history.drawing.archived&&<button type="button" className={primary} disabled={busy||!!draft||!!pending} onClick={()=>start("revise",history.drawing)}>Create revision</button>}
              <button type="button" className={button} disabled={busy||!!draft||!!pending} onClick={()=>start(history.drawing.archived?"restore":"archive",history.drawing)}>{history.drawing.archived?"Restore drawing":"Archive drawing"}</button>
            </>}</div>
          </div>
          <Snapshot metadata={history.drawing.metadata}/>
          <h4 className="font-semibold">Revision and lifecycle history</h4>
          <ol className="space-y-2">{history.events.map(e=><li key={e.eventId} className="rounded-lg border border-[#34516D] bg-[#08182B] p-3 text-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-2"><strong>Event {e.eventNo} · Revision {e.revisionNo} · {eventNames[e.operation]}</strong><time dateTime={e.recordedAt} className="text-xs text-[#A9C3D9]">{recorded(e.recordedAt)}</time></div>
            <p className="mt-1 break-words">{e.reason}</p><p className="mt-1 break-all text-xs text-[#A9C3D9]">Actor: {e.actorId}</p>
            {e.metadata&&<details className="mt-2"><summary className="cursor-pointer text-[#A5D8FF]">Technical snapshot</summary><div className="mt-3"><Snapshot metadata={e.metadata}/></div></details>}
          </li>)}</ol>
          {history.nextCursor&&<button className={button} type="button" disabled={busy||!!draft} onClick={()=>void view(history.drawing.drawingId,history.nextCursor!)}>Load older events</button>}
        </section>}
      </div>
    </dialog>
  </>;
}
