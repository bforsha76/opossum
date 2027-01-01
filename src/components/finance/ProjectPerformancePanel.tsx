"use client";

import {useEffect,useRef,useState} from "react";
import {ActionButton,Panel,StatusBadge,MetricCard} from "@/components/ui/OpossumUI";
import {readWorkspaceInfo} from "@/lib/authorization/workspaceClient";
import {subscribeWorkspaceSelection} from "@/lib/authorization/workspaceSelectionEvents";
import {createProjectLoader,loadProjectFinance,formatProjectUSD,type Metric,type Detail,type Register,type ReadState,type ReadRequest} from "@/lib/finance/projectPerformanceClient";

const muted="#A7C4DC";
const amount=(v:string|null)=>v===null?"Unavailable":formatProjectUSD(v);
const label=(s:string)=>s.toLowerCase().replace(/_/g," ").replace(/^./,c=>c.toUpperCase());
function Money({metric}:{metric:Metric}){
 const m=metric.state==="complete"?metric.amount:metric.state==="partial"?metric.knownSubtotal:null;
 return <div><div className="font-semibold tabular-nums break-all">{amount(m)}</div>
  <div className={"mt-1 text-xs "+(metric.state==="partial"?"text-amber-200":"text-[#A7C4DC]")}>{metric.state==="partial"?"Known subtotal · incomplete":metric.state==="unavailable"?"Unavailable":metric.coverage.eligible===0?"No eligible records":"Complete recorded sources"}</div></div>;
}
function Coverage({title,metric}:{title:string;metric:Metric}){
 const c=metric.coverage;
 return <div className="rounded-xl border border-[#315574] bg-[#08182B] p-4 space-y-2">
  <div className="flex items-center justify-between gap-2"><h4 className="text-sm font-semibold">{title}</h4><StatusBadge tone={metric.state==="complete"?"success":metric.state==="partial"?"warning":"neutral"}>{label(metric.state)}</StatusBadge></div>
  <Money metric={metric}/><p className="text-xs text-[#A7C4DC]">{c.known} known / {c.eligible} eligible · {c.unknown} missing · {c.invalid} invalid</p>
  {!c.sourceComplete&&<p className="text-xs text-amber-200">Source scan incomplete</p>}
  {metric.issues.length>0&&<ul className="text-xs text-amber-200 space-y-1">{metric.issues.map(i=><li key={i}>{label(i)}</li>)}</ul>}
 </div>;
}
function DetailView({data,accent}:{data:Detail;accent:string}){
 const {project:p,performance:x,evidence:e}=data.item;
 const rows=[{name:"Material",budget:x.planned.material,actual:x.operational.material,variance:x.variance.material},{name:"Labor",budget:x.planned.labor,actual:x.operational.labor,variance:x.variance.labor},{name:"Equipment / other",budget:x.planned.equipmentOther,actual:null,variance:{state:"unavailable" as const}}];
 const groups=[{title:"Awarded estimate references",items:e.awards.map(r=>r.estimateId+" · Revision "+r.revision)},{title:"Approved / implemented change references",items:e.changes.map(r=>"Change "+r.num+" · Sequence "+r.seq+" · "+label(r.state))},{title:"Material issue references",items:e.material.map(r=>r.issueId+" · Reservation "+r.reservationId+" · Returns: "+(r.returnIds.join(", ")||"None"))},{title:"Associated purchase line references",items:e.purchasing.map(r=>r.orderId+" · Line "+r.itemId)}];
 return <div className="space-y-5">
  <Panel title={p.reference+" · "+p.name} description={"Project snapshot: "+new Date(data.asOf).toLocaleString()+" · "+label(p.status)}>
   <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
    <MetricCard label="Recorded project value" value={amount(x.commercial.recordedValue)} detail="Not recognized revenue" color={accent}/>
    <MetricCard label="Revised direct budget" value={amount(x.planned.revisedDirectBudget)} detail="Award and eligible changes" color={accent}/>
    <MetricCard label="Known material + labor" value={amount(x.operational.knownMaterialAndLaborSubtotal)} detail={x.operational.recordedMaterialAndLaborCoverage==="complete_recorded_sources_only"?"Recorded sources only · not total actual cost":"Incomplete recorded sources"} color={accent}/>
    <MetricCard label="Associated open PO lines" value={amount(x.purchasing.associatedLineExposure.state==="complete"?x.purchasing.associatedLineExposure.amount:x.purchasing.associatedLineExposure.state==="partial"?x.purchasing.associatedLineExposure.knownSubtotal:null)} detail={x.purchasing.associatedLineExposure.state==="partial"?"Known subtotal · not allocated":"Not allocated; do not add to actuals"} color="#F2B86B"/>
   </div>
  </Panel>
  <Panel title="Commercial value bridge" description="Reconciliation must match before comparable budget-to-recorded-cost variances are shown.">
   <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4"><Coverage title="Original awarded price" metric={x.commercial.original}/><Coverage title="Approved / implemented changes" metric={x.commercial.changes}/>
   <div className="rounded-xl border border-[#315574] p-4"><p className="text-sm" style={{color:muted}}>Derived project value</p><p className="mt-2 text-xl font-semibold">{amount(x.commercial.derivedValue)}</p></div>
   <div className="rounded-xl border border-[#315574] p-4"><p className="text-sm" style={{color:muted}}>Recorded vs. derived</p><div className="mt-2"><StatusBadge tone={x.commercial.reconciliation==="matched"?"success":x.commercial.reconciliation==="mismatch"?"warning":"neutral"}>{label(x.commercial.reconciliation)}</StatusBadge></div></div></div>
  </Panel>
  <Panel title="Cost performance" description="Budget less recorded cost to date. Positive balances are not forecast savings; equipment and other actual costs are unavailable.">
   <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="text-xs text-[#A7C4DC]"><tr>{["Cost domain","Revised direct budget","Recorded cost to date","Budget less recorded"].map(h=><th key={h} scope="col" className="p-3">{h}</th>)}</tr></thead><tbody>{rows.map(r=><tr key={r.name} className="border-t border-[#315574]"><th scope="row" className="p-3">{r.name}</th><td className="p-3"><Money metric={r.budget}/></td><td className="p-3">{r.actual?<Money metric={r.actual}/>:"Unavailable"}</td><td className="p-3">{r.variance.state==="available"&&"amount" in r.variance?<span className={r.variance.amount.startsWith("-")?"text-red-300":"text-[#E8F2FF]"}>{formatProjectUSD(r.variance.amount)}</span>:"Unavailable"}</td></tr>)}</tbody></table></div>
   <div className="mt-4 grid gap-3 md:grid-cols-2"><Coverage title="Net issued material" metric={x.operational.material}/><Coverage title="Reviewed elapsed labor" metric={x.operational.labor}/></div>
  </Panel>
  <Panel title="Purchasing and financial readiness" description="Associated purchase line face value is distinct from actual costs, project allocations and accounts payable.">
   <div className="grid gap-3 lg:grid-cols-2"><Coverage title="Associated open purchase line exposure" metric={x.purchasing.associatedLineExposure}/><div className="grid gap-2 sm:grid-cols-2">{[["Allocated commitments","Allocation remains inactive"],["Actual equipment / other","No authorized cost source"],["Margin","Incomplete comparable costs"],["Forecast","No validated remaining-work basis"]].map(([title,why])=><div className="rounded-xl border border-[#315574] p-3" key={title}><p className="text-sm font-semibold">{title}</p><p className="text-sm text-[#A7C4DC] mt-1">Unavailable</p><p className="text-xs text-[#A7C4DC] mt-1">{why}</p></div>)}</div></div>
  </Panel>
  <Panel title="Source evidence" description="Read-only references associated with this project. No employee time-punch or identity details.">
   <p className="text-sm mb-3">Reviewed recorded shifts: {e.labor.reviewedRecordedShiftCount}</p>
   <div className="grid gap-3 md:grid-cols-2">{groups.map(g=><details key={g.title} className="rounded-xl border border-[#315574] p-3"><summary className="cursor-pointer text-sm font-semibold">{g.title} ({g.items.length})</summary><ul className="mt-2 text-xs text-[#A7C4DC] space-y-2 break-all">{g.items.slice(0,20).map((r,i)=><li key={i}>{r}</li>)}</ul>{g.items.length>20&&<p className="mt-2 text-xs text-[#A7C4DC]">Showing first 20 of {g.items.length} references.</p>}</details>)}</div>
  </Panel>
 </div>;
}
const failures={loading:"Loading authorized project financial data…",signedOut:"Sign in is required.",bindingRequired:"Confirm the selected workspace in Core.",forbidden:"Only workspace owners and administrators can view project finances.",workspaceChanged:"Workspace or role changed. Refresh Finance.",notFound:"Project unavailable in the current workspace.",sourceLimit:"The source scan exceeded its safety limit. No partial results are displayed.",error:"Project financial data could not be loaded. No previous figures are retained."};
export default function ProjectPerformancePanel({workspaceId,workspaceName,accent}:{workspaceId:string;workspaceName:string;accent:string}){
 const [register,setRegister]=useState<ReadState<Register>>({kind:"loading"}),[detail,setDetail]=useState<ReadState<Detail>>({kind:"loading"});
 const [selected,setSelected]=useState<string|null>(null),[limit,setLimit]=useState(10),[history,setHistory]=useState<(string|null)[]>([null]);
 const [revision,setRevision]=useState(0);
 const after=history[history.length-1];
 const detailSelection=useRef<string|null>(null);
 useEffect(()=>{
  let blocked=false;
  const invalidate=()=>{blocked=true;list.invalidate();info.invalidate();setSelected(null);detailSelection.current=null;setHistory([null]);};
  const deps={readWorkspaceInfo,send:(...args:Parameters<typeof fetch>)=>fetch(...args)};
  const list=createProjectLoader<ReadRequest,Register>(async(q,signal)=>{const r=await loadProjectFinance(deps,workspaceId,q,signal);return r.kind==="ready"?("items" in r.data?{kind:"ready",data:r.data}:{kind:"error"}):r;},setRegister);
  const info=createProjectLoader<ReadRequest,Detail>(async(q,signal)=>{const r=await loadProjectFinance(deps,workspaceId,q,signal);return r.kind==="ready"?("item" in r.data?{kind:"ready",data:r.data}:{kind:"error"}):r;},r=>{setDetail(r);if(r.kind==="signedOut"||r.kind==="forbidden"||r.kind==="bindingRequired"||r.kind==="workspaceChanged")list.invalidate()});
  const unsub=subscribeWorkspaceSelection(invalidate);
  if(!blocked){if(selected)void info.refresh({kind:"detail",projectId:selected});else void list.refresh({kind:"register",limit,after})}
  return ()=>{unsub();list.dispose();info.dispose()};
 },[workspaceId,selected,limit,after,revision]);
 // Hide stale values synchronously before starting a new request.
 function navigate(p:string|null){setRegister({kind:"loading"});setDetail({kind:"loading"});detailSelection.current=p;setSelected(p)}
 function page(c:(string|null)[]){setRegister({kind:"loading"});setHistory(c)}
 function refresh(){setRegister({kind:"loading"});setDetail({kind:"loading"});setRevision(x=>x+1)}
 const state=selected?detail:register;
 return <div className="space-y-5">
  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#315574] bg-[#10263E] p-4"><div><p className="font-semibold">{workspaceName}</p><p className="text-xs text-[#A7C4DC] mt-1">Project financial performance · operational read-only · USD</p></div><div className="flex flex-wrap gap-2"><StatusBadge tone="neutral">Posting disabled</StatusBadge>{!selected&&<label className="text-sm text-[#A7C4DC]">Rows <select className="ml-2 bg-[#08182B] border border-[#315574] rounded-md p-1 text-white" value={limit} onChange={e=>{setRegister({kind:"loading"});setLimit(Number(e.target.value));setHistory([null])}}>{[1,5,10].map(n=><option key={n}>{n}</option>)}</select></label>}{selected&&<ActionButton onClick={()=>navigate(null)}>Back to projects</ActionButton>}<ActionButton onClick={refresh} disabled={state.kind==="loading"}>Refresh projects</ActionButton></div></div>
  {state.kind!=="ready"?<Panel title="Project financial performance"><p role="status" aria-live="polite" className="text-sm text-[#A7C4DC]">{failures[state.kind]}</p></Panel>:selected&&detail.kind==="ready"&&detail.data.item.project.id===detailSelection.current?<DetailView data={detail.data} accent={accent}/>:!selected&&register.kind==="ready"?<Panel title="Project Financial Register" description={"Snapshot: "+new Date(register.data.asOf).toLocaleString()+" · Estimates, eligible changes, net issued materials and reviewed labor. Purchase exposure is not allocated cost."}>
   <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><p className="text-sm text-[#A7C4DC]">Page {history.length} · {register.data.items.length} projects</p></div>
   {register.data.items.length===0?<p className="p-5 text-sm text-[#A7C4DC]">No projects on this page.</p>:<div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="text-xs text-[#A7C4DC]">{["Project","Recorded value","Direct budget","Net material","Reviewed labor","Associated PO lines","Details"].map(h=><th scope="col" key={h} className="p-3">{h}</th>)}</tr></thead><tbody>{register.data.items.map(({project:p,performance:x})=><tr className="border-t border-[#315574]" key={p.id}><th scope="row" className="p-3 min-w-40"><div style={{color:accent}}>{p.reference}</div><div className="font-medium">{p.name}</div><div className="text-xs text-[#A7C4DC]">{label(p.status)}</div></th><td className="p-3">{amount(x.commercial.recordedValue)}<div className="text-xs mt-1 text-[#A7C4DC]">{label(x.commercial.reconciliation)}</div></td><td className="p-3">{amount(x.planned.revisedDirectBudget)}</td><td className="p-3"><Money metric={x.operational.material}/></td><td className="p-3"><Money metric={x.operational.labor}/></td><td className="p-3"><Money metric={x.purchasing.associatedLineExposure}/></td><td className="p-3"><ActionButton onClick={()=>navigate(p.id)}>View</ActionButton></td></tr>)}</tbody></table></div>}
   <div className="mt-4 flex gap-2 justify-end"><ActionButton disabled={history.length===1} onClick={()=>page(history.slice(0,-1))}>Previous</ActionButton><ActionButton disabled={!register.data.nextCursor} onClick={()=>{if(register.data.nextCursor)page([...history,register.data.nextCursor])}}>Next</ActionButton></div>
  </Panel>:null}
 </div>;
}
