"use client";

import {useEffect,useRef,useState} from "react";
import Link from "next/link";
import ProjectPerformancePanel from "@/components/finance/ProjectPerformancePanel";
import FinancialPlanningPanel from "@/components/finance/FinancialPlanningPanel";
import {ModulePage,ModuleHeader,MetricCard,Panel,StatusBadge,ActionButton,ProgressBar} from "@/components/ui/OpossumUI";
import {getModuleDefinition} from "@/lib/config/modules";
import {readWorkspaceInfo} from "@/lib/authorization/workspaceClient";
import {subscribeWorkspaceSelection} from "@/lib/authorization/workspaceSelectionEvents";
import {createFinanceLoader,formatUSD,loadFinance,type FinanceState} from "@/lib/finance/liveClient";
import type {Metric,Overview} from "@/lib/finance/contracts";

const definition=getModuleDefinition("finance");
const accent=definition.color;
const missingIssues:Record<string,string>={
 MISSING_PROJECT_VALUE:"Project value not recorded",INVALID_PROJECT_VALUE:"Invalid project value",
 MISSING_PO_UNIT_COST:"Purchase line price not recorded",INVALID_PO_LINE:"Invalid purchase line or order metadata"
};
function MetricValue({metric}:{metric:Metric}){
 const value=metric.state==="complete"?metric.amount:metric.state==="partial"?metric.knownSubtotal:null;
 return value===null?<span className="text-xl text-[#91ACC5]">Unavailable</span>:<span className="break-all">{formatUSD(value)}</span>;
}
function metricDetail(m:Metric){
 if(m.state==="unavailable")return "No reliable amount available";
 if(m.state==="partial")return "Known subtotal · incomplete";
 if(m.coverage.eligible===0)return "No eligible records";
 return "Complete · recorded source values";
}
function Coverage({title,metric,description}:{title:string;metric:Metric;description:string}){
 const c=metric.coverage;
 const tone=metric.state==="complete"?"success":metric.state==="partial"?"warning":"neutral";
 return <div className="space-y-3 rounded-xl border border-[#315574] bg-[#08182B] p-4">
  <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">{title}</h3><StatusBadge tone={tone}>{metric.state==="complete"?"Complete":metric.state==="partial"?"Partial":"Unavailable"}</StatusBadge></div>
  <p className="text-sm text-[#A7C4DC]">{description}</p>
  <div className="text-xl font-semibold" style={{color:accent}}><MetricValue metric={metric}/></div>
  {c.eligible>0?<ProgressBar label="Known record coverage" value={c.known/c.eligible*100} color={accent}/>:<p className="text-sm text-[#91ACC5]">No eligible records in this workspace.</p>}
  <dl className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
   {([["Eligible",c.eligible],["Known",c.known],["Missing",c.unknown],["Invalid",c.invalid]] as const).map(([key,value])=><div key={key}><dt className="text-[#91ACC5]">{key}</dt><dd className="mt-1 text-base font-semibold">{value.toLocaleString("en-US")}</dd></div>)}
  </dl>
  {metric.state!=="complete"&&<ul className="space-y-1 text-xs text-amber-200">{metric.issues.map(issue=><li key={issue}>{missingIssues[issue]}</li>)}</ul>}
 </div>;
}
function UnavailableCard({label,reason}:{label:string;reason:string}){
 return <div className="rounded-xl border border-[#315574] bg-[#08182B] p-4"><p className="text-sm text-[#A7C4DC]">{label}</p><p className="mt-2 font-semibold text-[#91ACC5]">Unavailable</p><p className="mt-2 text-xs leading-5 text-[#91ACC5]">{reason}</p></div>;
}
function Loaded({overview,workspaceName}:{overview:Overview;workspaceName:string}){
 const {activeProjectValue,openPurchaseCommitment}=overview.metrics;
 return <>
  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#284663] bg-[#10263E] px-5 py-4">
   <div><p className="text-sm font-semibold text-[#E8F2FF]">{workspaceName}</p><p className="mt-1 text-xs text-[#A7C4DC]">Snapshot: {new Date(overview.asOf).toLocaleString()}</p></div>
   <div className="flex flex-wrap gap-2"><StatusBadge tone="success">Live operational data</StatusBadge><StatusBadge tone="neutral">Read-only · USD</StatusBadge></div>
  </div>
  <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
   <MetricCard label="Active Project Value" value={<MetricValue metric={activeProjectValue}/>} detail={metricDetail(activeProjectValue)} color={accent}/>
   <MetricCard label="Open Purchase Commitments" value={<MetricValue metric={openPurchaseCommitment}/>} detail={metricDetail(openPurchaseCommitment)} color="#F2B86B"/>
   <MetricCard label="Cash Position" value={<span className="text-xl text-[#91ACC5]">Unavailable</span>} detail="No authorized cash source" color="#91ACC5"/>
   <MetricCard label="Project Profitability" value={<span className="text-xl text-[#91ACC5]">Unavailable</span>} detail="Complete comparable costs unavailable" color="#91ACC5"/>
  </div>
  <div className="grid gap-5 xl:grid-cols-2">
   <Panel title="Operational Financial Overview" description="Source-based values, not recognized revenue or accounts payable.">
    <div className="space-y-4">
     <Coverage title="Active project records" metric={activeProjectValue} description="Recorded project value for active-lifecycle records, including completed projects not retired."/>
     <Coverage title="Remaining ordered material" metric={openPurchaseCommitment} description="Remaining order quantities at recorded line prices, rounded to cents before aggregation."/>
    </div>
   </Panel>
   <Panel title="Financial Readiness" description="Availability of authoritative financial sources.">
    <div className="space-y-4">
     <div className="rounded-xl border border-[#315574] bg-[#08182B] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">Financial foundation</h3><StatusBadge tone="neutral">{overview.foundation.state==="installed_inactive"?"Installed · inactive":"Not installed"}</StatusBadge></div>
      <p className="mt-3 text-sm text-[#A7C4DC]">Posting is disabled. Inventory valuation, allocated purchasing costs and actual financial costs are not yet available.</p>
     </div>
     <UnavailableCard label="Operating Budgets" reason="Verified financial budget source not established."/>
     <UnavailableCard label="Actual Project Costs" reason="See Project Performance for recorded material and reviewed labor costs; total actual costs remain unavailable."/>
    </div>
   </Panel>
  </div>
  <Panel title="Accounts Payable and Receivable">
   <div className="grid gap-4 lg:grid-cols-3"><UnavailableCard label="Accounts Receivable" reason="No authorized invoice/receivables source."/><UnavailableCard label="Accounts Payable" reason="No authorized supplier invoice/payables source."/><UnavailableCard label="Recognized Revenue" reason="Project values are not recognized revenue."/></div>
  </Panel>
  <Panel title="Transaction Activity"><p className="text-sm text-[#A7C4DC]">Transaction posting and financial statements are not available in this read-only release.</p></Panel>
 </>;
}
const messages:Record<Exclude<FinanceState["kind"],"ready">,{title:string;detail:string}>={
 loading:{title:"Loading Finance",detail:"Confirming your workspace and retrieving financial information."},
 signedOut:{title:"Sign in required",detail:"Sign in to view authorized workspace financial information."},
 noWorkspace:{title:"No workspace selected",detail:"Choose a workspace in Core to continue."},
 bindingRequired:{title:"Workspace selection required",detail:"Confirm your current workspace in Core, then refresh Finance."},
 forbidden:{title:"Finance access restricted",detail:"Only authorized workspace owners and administrators can view this information."},
 workspaceChanged:{title:"Workspace changed",detail:"Refresh to load the currently selected workspace."},
 error:{title:"Finance temporarily unavailable",detail:"No previous or demonstration figures are displayed. Refresh to try again."}
};
export default function FinancePage(){
 const [state,setState]=useState<FinanceState>({kind:"loading"});
 const [view,setView]=useState<"overview"|"projects"|"planning">("overview");
 const viewRef=useRef<"overview"|"projects"|"planning">("overview");
 const refresh=useRef<()=>void>(()=>{});
 useEffect(()=>{
  const loader=createFinanceLoader(signal=>loadFinance({readWorkspaceInfo,send:(...args)=>fetch(...args)},signal),setState);
  let pending=false;let visible=!document.hidden;let focused=true;
  const reload=()=>{if(!pending&&visible&&focused)void loader.refresh()};
  refresh.current=reload;
  const unsubscribe=subscribeWorkspaceSelection(phase=>{pending=phase==="changing";loader.invalidate();if(!pending)reload()});
  const blur=()=>{focused=false;loader.invalidate()};
  const focus=()=>{focused=true;pending=false;reload()};
  const visibility=()=>{visible=!document.hidden;if(!visible)loader.invalidate();else {pending=false;focused=document.hasFocus();reload()}};
  const pageHide=()=>{focused=false;loader.invalidate()};
  const pageShow=()=>{focused=true;pending=false;visible=!document.hidden;reload()};
  window.addEventListener("blur",blur);window.addEventListener("focus",focus);document.addEventListener("visibilitychange",visibility);
  window.addEventListener("pagehide",pageHide);window.addEventListener("pageshow",pageShow);
  const timer=window.setInterval(()=>{if(viewRef.current!=="planning")reload()},60000);
  reload();
  return ()=>{loader.dispose();refresh.current=()=>{};unsubscribe();window.clearInterval(timer);window.removeEventListener("blur",blur);window.removeEventListener("focus",focus);document.removeEventListener("visibilitychange",visibility);window.removeEventListener("pagehide",pageHide);window.removeEventListener("pageshow",pageShow)};
 },[]);
 return <ModulePage>
  <ModuleHeader module={definition} actions={<ActionButton variant="primary" onClick={()=>refresh.current()} disabled={state.kind==="loading"}>Refresh Finance</ActionButton>}/>
  {state.kind==="ready"?<>
   <nav aria-label="Finance views" className="flex flex-wrap gap-2 border-b border-[#315574] pb-3">
    {([["overview","Overview"],["projects","Project Performance"],["planning","Planning & Forecasting"]] as const).map(([k,name])=><button key={k} type="button" aria-pressed={view===k} onClick={()=>{viewRef.current=k;setView(k)}} className="rounded-lg border px-4 py-2 text-sm font-semibold" style={{borderColor:view===k?accent:"#315574",background:view===k?"#123A35":"#08182B",color:view===k?accent:"#A7C4DC"}}>{name}</button>)}
   </nav>
   {view==="overview"?<Loaded overview={state.overview} workspaceName={state.workspaceName}/>:view==="projects"?<ProjectPerformancePanel key={state.overview.workspaceId} workspaceId={state.overview.workspaceId} workspaceName={state.workspaceName} accent={accent}/>:<FinancialPlanningPanel key={state.overview.workspaceId} workspaceId={state.overview.workspaceId} workspaceName={state.workspaceName} accent={accent}/>}
  </>:<Panel title={messages[state.kind].title}>
   <div role={state.kind==="error"||state.kind==="forbidden"?"alert":"status"} aria-live="polite" className="space-y-4">
    <p className="text-sm text-[#A7C4DC]">{messages[state.kind].detail}</p>
    {state.kind==="signedOut"?<Link href="/login" className="text-sm font-semibold underline" style={{color:accent}}>Sign in</Link>:state.kind==="noWorkspace"||state.kind==="bindingRequired"||state.kind==="workspaceChanged"?<Link href="/" className="text-sm font-semibold underline" style={{color:accent}}>Return to Core</Link>:null}
   </div>
  </Panel>}
 </ModulePage>;
}
