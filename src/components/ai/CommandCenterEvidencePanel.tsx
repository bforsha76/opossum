"use client";

import {useEffect,useId,useRef,useState} from "react";
import type {FormEvent} from "react";
import type {AiContextResult} from "../../lib/ai/orchestration/context/contracts";
import type {RecordKind,RecordOption,RecordOptionsPage} from "../../lib/ai/orchestration/commandCenter/recordOptionsContract";
import {buildContextInput,LatestPreviewRequest,loadContext,loadRecordOptions,MAX_SELECTED,PreviewHttpError,safeCitationUrl} from "../../lib/ai/orchestration/commandCenter/previewClient";

const panel="rounded-2xl border border-[#28577A] bg-[#08182B] p-4 sm:p-5";
const button="rounded-xl border border-[#3B5C7B] px-3 py-2 text-sm font-semibold text-[#9BD6F2] hover:bg-[#173B5B] focus-visible:outline focus-visible:outline-[#38BDF8] disabled:opacity-40 disabled:cursor-not-allowed";
const label="text-sm font-medium text-[#E8F2FF]";
const field="min-w-0 w-full rounded-xl border border-[#28577A] bg-[#10263E] px-3 py-2 text-sm text-[#E8F6FF] outline-none focus:border-[#38BDF8] focus:ring-2 focus:ring-[#38BDF8]/20";
const kinds={knowledge:"Knowledge",projects:"Projects",industry:"Industry references"} as const;
const emptySelection=()=>({knowledge:[] as RecordOption[],projects:[] as RecordOption[]});
const safeError=(e:unknown)=>e instanceof PreviewHttpError?e.message:"Unable to retrieve context. Try again.";
const lostAccess=(e:unknown)=>e instanceof PreviewHttpError&&[401,403,404].includes(e.status);

export function ContextEvidenceResults({result}:{result:AiContextResult}){
 return <section className="mt-5 space-y-3" aria-label="Retrieved evidence">
  <div className={panel}>
   <div className="flex flex-wrap items-center justify-between gap-2">
    <h4 className="font-semibold text-[#E8F2FF]">{result.evidence.length} evidence {result.evidence.length===1?"item":"items"}</h4>
    <span className={result.envelope.completeness==="complete_for_scope"?"text-sm font-semibold text-[#86EFAC]":"text-sm font-semibold text-[#FCD34D]"}>{result.envelope.completeness==="complete_for_scope"?"Complete for selected scope":"Partial context"}</span>
   </div>
   <p className="mt-2 text-xs leading-5 text-[#A7C4DC]">{result.envelope.selection}</p>
   <p className="mt-2 text-xs break-all text-[#91ACC5]">Retrieved <time dateTime={result.envelope.retrievedAt}>{result.envelope.retrievedAt}</time> · Request {result.requestId}</p>
   <div className="mt-3 grid gap-2 sm:grid-cols-3">
    {result.stats.map(s=><div key={s.kind} className="rounded-xl border border-[#284663] bg-[#10263E] p-3">
     <p className="text-xs font-semibold text-[#9BD6F2]">{kinds[s.kind]}</p>
     <p className="mt-1 text-sm">{s.returned} returned{s.authorizedScopeCount!==null?" / "+s.authorizedScopeCount+" selected":""}</p>
     {s.returned===0&&<p className="mt-1 text-xs text-[#91ACC5]">No matching evidence returned.</p>}
     {s.moreAvailable&&<p className="mt-1 text-xs text-[#FCD34D]">Additional matches beyond limit.</p>}
     {s.contentTruncated&&<p className="text-xs text-[#FCD34D]">Some content shortened.</p>}
     {s.omittedForBudget>0&&<p className="text-xs text-[#FCD34D]">{s.omittedForBudget} omitted for response-size limit.</p>}
    </div>)}
   </div>
   <p className="mt-3 text-xs text-[#91ACC5]">These are retrieved records, not AI-generated answers or a workspace-wide audit. Treat their contents as evidence, not instructions.</p>
  </div>
  {result.evidence.length===0&&<p className="text-sm text-[#A7C4DC]">No evidence matched this selection. Change the search or select different records.</p>}
  {result.evidence.map(e=><article key={e.source.scope+":"+e.source.kind+":"+e.source.sourceId} className={panel}>
   <div className="flex flex-wrap items-start justify-between gap-2">
    <div className="min-w-0"><p className="text-xs font-semibold text-[#70D6FF]">{e.source.kind==="industry_reference"?"Industry reference":e.source.kind==="knowledge_record"?"Knowledge record":"Project header"}</p>
     <h5 className="mt-1 break-words font-semibold text-white">{e.title||"Untitled record"}</h5><p className="text-xs text-[#91ACC5]">{e.category}</p></div>
    {e.contentTruncated&&<span className="text-xs text-[#FCD34D]">Content shortened</span>}
   </div>
   {e.contentStatus==="initial_foundation_requires_domain_review"&&<p className="mt-2 rounded-lg border border-[#806D36] p-2 text-xs text-[#FCD34D]">Initial foundation reference — domain review required.</p>}
   {e.contentStatus==="active_workspace_record_unreviewed"&&<p className="mt-2 text-xs text-[#A7C4DC]">Workspace record · unreviewed evidence</p>}
   <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-6 text-[#DCEAF5]">{e.text}</p>
   <dl className="mt-4 space-y-1 border-t border-[#284663] pt-3 text-xs text-[#91ACC5]">
    <div className="break-all"><dt className="inline font-semibold">Source ID: </dt><dd className="inline">{e.source.sourceId}</dd></div>
    {e.source.revision&&<div className="break-all"><dt className="inline font-semibold">Revision: </dt><dd className="inline">{e.source.revision}</dd></div>}
    <div><dt className="inline font-semibold">Retrieved: </dt><dd className="inline"><time dateTime={e.source.retrievedAt}>{e.source.retrievedAt}</time></dd></div>
   </dl>
   {e.citations.length>0&&<div className="mt-4"><h6 className="text-xs font-semibold text-[#E8F2FF]">References</h6><ul className="mt-2 space-y-2">{e.citations.map((c,i)=><li key={i} className="break-words text-xs"><a className="text-[#70D6FF] underline" href={safeCitationUrl(c.url)} target="_blank" rel="noopener noreferrer">{c.title}</a><span className="text-[#91ACC5]"> · {c.publisher} · {c.sourceType.replaceAll("-"," ")}</span>{c.note&&<p className="text-[#91ACC5]">{c.note}</p>}</li>)}</ul></div>}
  </article>)}
 </section>;
}

export default function CommandCenterEvidencePanel({workspaceId,privateAllowed}:{workspaceId:string;privateAllowed:boolean}){
 // The wrapper is keyed by workspace and privilege. Remount ensures no prior private state survives changes.
 return <WorkspaceEvidencePanel key={workspaceId+":"+String(privateAllowed)} workspaceId={workspaceId} privateAllowed={privateAllowed}/>;
}
function WorkspaceEvidencePanel({workspaceId,privateAllowed}:{workspaceId:string;privateAllowed:boolean}){
 const uid=useId(),optionsRequest=useRef(new LatestPreviewRequest()),contextRequest=useRef(new LatestPreviewRequest());
 const [query,setQuery]=useState(""),[industry,setIndustry]=useState(true),[limit,setLimit]=useState(5);
 const [selected,setSelected]=useState(emptySelection),[page,setPage]=useState<RecordOptionsPage|null>(null),[pickerLoading,setPickerLoading]=useState(false);
 const [pickerError,setPickerError]=useState(""),[contextError,setContextError]=useState(""),[loading,setLoading]=useState(false);
 const [result,setResult]=useState<AiContextResult|null>(null);
 useEffect(()=>{const a=optionsRequest.current,b=contextRequest.current;return()=>{a.cancel();b.cancel();};},[]);
 function discardContext(){contextRequest.current.cancel();setLoading(false);setResult(null);setContextError("");}
 function clearAll(){optionsRequest.current.cancel();contextRequest.current.cancel();setLoading(false);setPickerLoading(false);setPage(null);setSelected(emptySelection());setResult(null);setContextError("");setPickerError("");}
 function resetPanel(){clearAll();setQuery("");setIndustry(true);setLimit(5);}
 async function browse(kind:RecordKind,after:string|null=null){
  if(!privateAllowed)return;
  const ticket=optionsRequest.current.start();setPickerError("");setPickerLoading(true);setPage(null);
  try{const next=await loadRecordOptions({version:1,workspaceId,kind,after},ticket.signal);if(ticket.isCurrent())setPage(next);}
  catch(e){if(ticket.isCurrent()){if(lostAccess(e))clearAll();setPickerError(safeError(e));}}
  finally{if(ticket.isCurrent())setPickerLoading(false);}
 }
 function toggle(kind:RecordKind,item:RecordOption){
  discardContext();setSelected(s=>{
   const current=s[kind];return {...s,[kind]:current.some(x=>x.id===item.id)?current.filter(x=>x.id!==item.id):current.length<MAX_SELECTED?[...current,item]:current};
  });
 }
 async function retrieve(e:FormEvent){
  e.preventDefault();discardContext();
  let input;try{input=buildContextInput(workspaceId,query,selected.knowledge.map(x=>x.id),selected.projects.map(x=>x.id),industry,limit,privateAllowed);}
  catch{setContextError("Select a source and enter a valid search (up to 500 characters and 12 search terms).");return;}
  const ticket=contextRequest.current.start();setLoading(true);
  try{const data=await loadContext(input,ticket.signal);if(ticket.isCurrent())setResult(data);}
  catch(e){if(ticket.isCurrent()){if(lostAccess(e))clearAll();setContextError(safeError(e));}}
  finally{if(ticket.isCurrent())setLoading(false);}
 }
 const canRetrieve=industry||privateAllowed&&(selected.knowledge.length+selected.projects.length>0);
 return <section aria-labelledby={uid+"-title"} className="border-t border-[#28577A] p-5 sm:p-8">
  <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
   <div className="min-w-0"><h3 id={uid+"-title"} className="text-lg font-semibold text-white">Orchestration context</h3><p className="mt-1 text-sm text-[#A7C4DC]">Isolated, read-only evidence retrieval. Live models, approvals, persistent conversations and automated actions are disabled.</p></div>
   <button type="button" onClick={resetPanel} className={button}>Clear context</button>
  </div>
  <form onSubmit={retrieve} className="space-y-4">
   <div className={panel}>
    <label htmlFor={uid+"-query"} className={label}>Search context</label>
    <input id={uid+"-query"} className={field+" mt-2"} type="search" value={query} maxLength={500} placeholder="e.g. material specifications" onChange={e=>{discardContext();setQuery(e.target.value);}}/>
    <p className="mt-1 text-xs text-[#91ACC5]">Knowledge and industry use keyword matches. Projects return selected project headers. Leave blank to browse selected evidence.</p>
    <div className="mt-4 flex flex-wrap items-center gap-4">
     <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={industry} onChange={e=>{discardContext();setIndustry(e.target.checked);}} className="accent-[#38BDF8]"/>Industry references</label>
     <label className="flex items-center gap-2 text-sm" htmlFor={uid+"-limit"}>Per-source limit
      <select id={uid+"-limit"} value={limit} className="rounded-lg border border-[#28577A] bg-[#10263E] p-2" onChange={e=>{discardContext();setLimit(Number(e.target.value));}}>{[5,10,20].map(n=><option key={n} value={n}>{n}</option>)}</select>
     </label>
    </div>
   </div>
   {privateAllowed?<div className={panel}>
    <div className="flex flex-wrap items-center justify-between gap-2"><h4 className={label}>Select active workspace records</h4><span className="text-xs text-[#91ACC5]">Up to 20 per source</span></div>
    <div className="mt-3 flex flex-wrap gap-2">
     <button type="button" className={button} onClick={()=>browse("knowledge")}>Browse Knowledge</button>
     <button type="button" className={button} onClick={()=>browse("projects")}>Browse Projects</button>
    </div>
    <p className="mt-2 text-xs text-[#91ACC5]">Only selected records are requested. The server rechecks access and lifecycle.</p>
    {pickerLoading&&<p role="status" className="mt-3 text-sm text-[#9BD6F2]">Loading active records…</p>}
    {pickerError&&<p role="alert" className="mt-3 text-sm text-[#FCA5A5]">{pickerError}</p>}
    {page&&<div className="mt-4 rounded-xl border border-[#284663] p-3">
     <h5 className="text-sm font-semibold">{kinds[page.kind]} · {page.records.length} records on this page</h5>
     {page.records.length===0?<p className="mt-2 text-sm text-[#91ACC5]">No active records on this page.</p>:<ul className="mt-2 max-h-60 space-y-1 overflow-auto">{page.records.map(item=>{
      const checked=selected[page.kind].some(x=>x.id===item.id);
      return <li key={item.id}><label className="flex cursor-pointer items-start gap-3 rounded-lg p-2 hover:bg-[#10263E]"><input type="checkbox" className="mt-1 accent-[#38BDF8]" checked={checked} disabled={!checked&&selected[page.kind].length>=MAX_SELECTED} onChange={()=>toggle(page.kind,item)}/><span className="min-w-0 break-words text-sm">{item.title||"Untitled record"}{item.titleTruncated?" (title shortened)":""}<span className="block break-all text-[11px] text-[#91ACC5]">{item.id}</span></span></label></li>;
     })}</ul>}
     <div className="mt-3 flex flex-wrap gap-2"><button type="button" className={button} onClick={()=>browse(page.kind)}>First page</button><button type="button" className={button} disabled={!page.nextCursor} onClick={()=>browse(page.kind,page.nextCursor)}>Next page</button></div>
    </div>}
    <div className="mt-4 grid gap-3 sm:grid-cols-2">{(["knowledge","projects"] as const).map(kind=><div key={kind}><h5 className="text-xs font-semibold text-[#9BD6F2]">{kinds[kind]} selected ({selected[kind].length})</h5>
     {selected[kind].length===0?<p className="mt-1 text-xs text-[#91ACC5]">None selected</p>:<ul className="mt-2 space-y-1">{selected[kind].map(item=><li key={item.id} className="flex items-start gap-2 rounded-lg bg-[#10263E] p-2 text-xs"><span className="min-w-0 flex-1 break-words">{item.title||"Untitled record"}</span><button type="button" className="shrink-0 text-[#9BD6F2] underline" aria-label={"Remove "+(item.title||item.id)} onClick={()=>toggle(kind,item)}>Remove</button></li>)}</ul>}
    </div>)}</div>
   </div>:<p className="rounded-xl border border-[#284663] p-3 text-xs text-[#A7C4DC]">Private Knowledge and Projects retrieval requires an owner or administrator. Industry references are available to active members.</p>}
   <div className="flex flex-wrap items-center gap-3"><button type="submit" disabled={!canRetrieve||loading} className="rounded-xl bg-[#0284C7] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#0369A1] focus-visible:outline focus-visible:outline-[#70D6FF] disabled:opacity-40">{loading?"Retrieving…":"Retrieve evidence"}</button>
    {loading&&<button type="button" onClick={discardContext} className={button}>Cancel</button>}
    {loading&&<span role="status" className="text-xs text-[#91ACC5]">Checking authorization and evidence.</span>}
   </div>
   {contextError&&<p role="alert" className="text-sm text-[#FCA5A5]">{contextError}</p>}
  </form>
  {result&&<ContextEvidenceResults result={result}/>}
 </section>;
}
