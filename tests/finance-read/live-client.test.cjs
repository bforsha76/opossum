const test=require("node:test"),a=require("node:assert/strict");
const {parseOverview,formatUSD,loadFinance,createFinanceLoader}=require("../dist/lib/finance/liveClient.js");
const {createWorkspaceClient}=require("../dist/lib/authorization/workspaceClient.js");
const w="10000000-0000-4000-8000-000000000001",other="10000000-0000-4000-8000-000000000002",user="30000000-0000-4000-8000-000000000001";
const coverage={eligible:1,known:1,unknown:0,invalid:0};
const project={currency:"USD",basis:"active_project_recorded_value",state:"complete",coverage,amount:"42.12"};
const po={currency:"USD",basis:"ordered_po_remaining_at_line_price",state:"partial",coverage:{eligible:3,known:1,unknown:1,invalid:1},knownSubtotal:"10.01",issues:["MISSING_PO_UNIT_COST","INVALID_PO_LINE"]};
const unavailable=[
 ...["cashPosition","accountsReceivable","accountsPayable","recognizedRevenue","verifiedBudgets","financialStatements"].map(metric=>({metric,reason:"NO_AUTHORIZED_SOURCE"})),
 ...["inventoryValuation","financialActualCost","allocatedPurchaseCost"].map(metric=>({metric,reason:"FINANCE_INACTIVE"})),
 ...["estimatedProjectProfitability","legacyMaterialCost","reviewedLaborCost","receivedPurchaseValue"].map(metric=>({metric,reason:"NOT_IMPLEMENTED"}))];
const valid={contractVersion:"1",workspaceId:w,asOf:"2026-12-31T20:24:38.000Z",mode:"operational_read_only",currency:"USD",foundation:{state:"installed_inactive",postingEnabled:false},metrics:{activeProjectValue:project,openPurchaseCommitment:po},unavailable};
const clone=v=>structuredClone(v);
test("canonical overview parses exactly",()=>a.deepEqual(parseOverview(valid,w),valid));
test("known zero and empty remain complete",()=>{const v=clone(valid);v.metrics.activeProjectValue={...project,coverage:{eligible:0,known:0,unknown:0,invalid:0},amount:"0.00"};a.equal(parseOverview(v,w).metrics.activeProjectValue.amount,"0.00")});
test("all unknown unavailable no amount",()=>{const v=clone(valid);v.metrics.activeProjectValue={basis:project.basis,currency:"USD",state:"unavailable",coverage:{eligible:1,known:0,unknown:1,invalid:0},issues:["MISSING_PROJECT_VALUE"]};const m=parseOverview(v,w).metrics.activeProjectValue;a.equal(m.state,"unavailable");a.ok(!("amount" in m))});
const alterations=[
 ["wrong workspace",v=>v.workspaceId=other],["version",v=>v.contractVersion="2"],["currency",v=>v.currency="EUR"],["mode",v=>v.mode="write"],
 ["timestamp",v=>v.asOf="2026-02-30T00:00:00.000Z"],["missing timestamp",v=>delete v.asOf],["posting enabled",v=>v.foundation.postingEnabled=true],
 ["foundation unknown",v=>v.foundation.state="active"],["missing metric",v=>delete v.metrics.activeProjectValue],
 ["cross-basis",v=>v.metrics.activeProjectValue.basis=po.basis],["float amount",v=>v.metrics.activeProjectValue.amount=42.12],
 ["noncanonical amount",v=>v.metrics.activeProjectValue.amount="42.1"],["negative amount",v=>v.metrics.activeProjectValue.amount="-42.12"],
 ["NaN",v=>v.metrics.activeProjectValue.amount="NaN"],["unknown coverage",v=>v.metrics.activeProjectValue.coverage.unknown=1],
 ["unsafe count",v=>v.metrics.activeProjectValue.coverage.known=9007199254740992],["string count",v=>v.metrics.activeProjectValue.coverage.eligible="1"],
 ["wrong partial issue",v=>v.metrics.openPurchaseCommitment.issues=["INVALID_PO_LINE"]],["partial amount property",v=>v.metrics.openPurchaseCommitment.amount="10.01"],
 ["unknown missing entry",v=>v.unavailable.pop()],["duplicate missing entry",v=>v.unavailable[1]=v.unavailable[0]],["incorrect reason",v=>v.unavailable[0].reason="FINANCE_INACTIVE"],
 ["extra source data",v=>v.userId=user],["extra metric data",v=>v.metrics.activeProjectValue.rawRows=[]]
];
for(const [name,change] of alterations)test("reject "+name,()=>{const v=clone(valid);change(v);a.throws(()=>parseOverview(v,w))});
for(const [x,y] of [["0.00","$0.00"],["0.01","$0.01"],["1000.12","$1,000.12"],["999999999999999999999999999999999999.99","$999,999,999,999,999,999,999,999,999,999,999,999.99"]])test("format "+x,()=>a.equal(formatUSD(x),y));
function info(role="owner",id=w,u=user,bound=true){return {userId:u,workspaces:[{id,name:"Workspace",role}],current:{id,name:"Workspace",role},members:[],selectionBound:bound}}
function deps(first=info(),second=first,status=200,payload=valid){let calls=[],reads=0;return {calls,readWorkspaceInfo:async()=>{calls.push("workspace");return ++reads===1?first:second},send:async(url,init)=>{calls.push([url,init]);return new Response(JSON.stringify(payload),{status,headers:{"Content-Type":"application/json"}})}}}
const sig=()=>new AbortController().signal;
test("successful load validates before and after and uses no-store",async()=>{const d=deps();const r=await loadFinance(d,sig());a.equal(r.kind,"ready");a.equal(r.workspaceName,"Workspace");a.equal(d.calls.length,3);a.equal(d.calls[0],"workspace");a.equal(d.calls[2],"workspace");a.equal(d.calls[1][0],"/api/finance/overview?workspaceId="+w);a.equal(d.calls[1][1].cache,"no-store");a.equal(d.calls[1][1].credentials,"same-origin");a.equal(d.calls[1][1].redirect,"error")});
for(const [label,first,expected] of [["anonymous",null,"signedOut"],["no workspace",{...info(),current:null,selectionBound:false},"noWorkspace"],["unbound",info("owner",w,user,false),"bindingRequired"],["manager",info("manager"),"forbidden"],["member",info("member"),"forbidden"],["viewer",info("viewer"),"forbidden"]])test(label+" no data request",async()=>{const d=deps(first);a.equal((await loadFinance(d,sig())).kind,expected);a.deepEqual(d.calls,["workspace"])});
test("admin accepted",async()=>a.equal((await loadFinance(deps(info("admin")),sig())).kind,"ready"));
for(const [status,expected] of [[401,"signedOut"],[403,"forbidden"],[409,"bindingRequired"],[500,"error"],[503,"error"],[404,"error"]])test("HTTP "+status+" no ready state",async()=>a.equal((await loadFinance(deps(info(),info(),status),sig())).kind,expected));
for(const [label,second,expected] of [["different workspace",info("owner",other),"workspaceChanged"],["different role",info("admin"),"workspaceChanged"],["missing bind",info("owner",w,user,false),"workspaceChanged"],["other user",info("owner",w,other),"workspaceChanged"],["session lost",null,"signedOut"]])test("reconfirm "+label,async()=>{const r=await loadFinance(deps(info(),second),sig());a.equal(r.kind,expected);a.ok(!("overview" in r))});
test("mismatched response throws",async()=>await a.rejects(loadFinance(deps(info(),info(),200,{...valid,workspaceId:other}),sig())));
test("malformed JSON rejects",async()=>{const d=deps();d.send=async()=>new Response("html",{status:200});await a.rejects(loadFinance(d,sig()))});
test("aborted before request",async()=>{const c=new AbortController(),d=deps();c.abort();await a.rejects(loadFinance(d,c.signal));a.equal(d.calls.length,0)});
function deferred(){let resolve,reject;return {promise:new Promise((r,j)=>{resolve=r;reject=j}),resolve,reject}}
test("old response cannot overwrite newer workspace",async()=>{
 const p=deferred(),q=deferred(),states=[],signals=[];let n=0;const l=createFinanceLoader(s=>{signals.push(s);return (++n===1?p:q).promise},s=>states.push(s));
 const one=l.refresh();const two=l.refresh();a.equal(signals[0].aborted,true);q.resolve({kind:"ready",workspaceName:"New",overview:{...valid,workspaceId:other}});await two;p.resolve({kind:"ready",workspaceName:"Old",overview:valid});await one;
 a.equal(states.at(-1).workspaceName,"New");a.equal(states.filter(x=>x.kind==="ready").length,1);
});
test("invalidation drops ready data and aborts old request",async()=>{const p=deferred(),states=[];const l=createFinanceLoader(()=>p.promise,s=>states.push(s));const r=l.refresh();l.invalidate();p.resolve({kind:"ready",overview:valid,workspaceName:"old"});await r;a.deepEqual(states,[{kind:"loading"},{kind:"loading"}])});
test("refresh immediately clears previously published values",async()=>{let n=0;const p=deferred(),states=[];const l=createFinanceLoader(()=>++n===1?Promise.resolve({kind:"ready",overview:valid,workspaceName:"Old"}):p.promise,s=>states.push(s));await l.refresh();const r=l.refresh();a.deepEqual(states.at(-1),{kind:"loading"});p.reject(Error("network"));await r;a.deepEqual(states.at(-1),{kind:"error"})});
test("disposed generation cannot publish",async()=>{const p=deferred(),states=[];const l=createFinanceLoader(()=>p.promise,s=>states.push(s));const r=l.refresh();l.dispose();p.resolve({kind:"ready",overview:valid});await r;a.deepEqual(states,[{kind:"loading"}])});
test("old error does not overwrite newer success",async()=>{const p=deferred(),q=deferred(),states=[];let n=0;const l=createFinanceLoader(()=>++n===1?p.promise:q.promise,s=>states.push(s));const one=l.refresh(),two=l.refresh();q.resolve({kind:"ready",overview:valid,workspaceName:"New"});await two;p.reject(Error("old"));await one;a.equal(states.at(-1).kind,"ready")});
test("workspace selection notification fires before and after even on failure; no data in signal",async()=>{
 const events=[],writes=[];
 const old=globalThis.window,OldEvent=globalThis.CustomEvent;
 globalThis.window={dispatchEvent:e=>events.push(e.detail),localStorage:{setItem:(k,v)=>writes.push([k,v])}};
 if(!globalThis.CustomEvent)globalThis.CustomEvent=class {constructor(type,init){this.type=type;this.detail=init.detail}};
 try{
  const client=createWorkspaceClient(async()=>{a.deepEqual(events,["changing"]);return new Response(JSON.stringify({error:"denied"}),{status:403})},async fn=>fn(),()=>true);
  await a.rejects(client.action({action:"select",workspaceId:w}));a.deepEqual(events,["changing","changed"]);
  a.equal(writes.length,2);a.ok(writes.every(x=>!x[1].includes(w)&&!x[1].includes(user)&&!x[1].includes("role")));
 }finally{if(old===undefined)delete globalThis.window;else globalThis.window=old;if(OldEvent===undefined)delete globalThis.CustomEvent;else globalThis.CustomEvent=OldEvent}
});
test("nonselection workspace action does not emit change event",async()=>{
 const client=createWorkspaceClient(async()=>new Response(JSON.stringify({success:true}),{status:200}),async fn=>fn(),()=>true);a.deepEqual(await client.action({action:"addMember"}),{success:true});
});
test("cross-tab selection signals are validated and unsubscribe removes listeners",()=>{
 const {subscribeWorkspaceSelection}=require("../dist/lib/authorization/workspaceSelectionEvents.js");
 const old=globalThis.window,events=[],listeners=new Map();
 globalThis.window={addEventListener:(n,f)=>listeners.set(n,f),removeEventListener:(n,f)=>{if(listeners.get(n)===f)listeners.delete(n)}};
 try{
  const no=subscribeWorkspaceSelection(p=>events.push(p));
  listeners.get("opossum:workspace-selection")({detail:"changing"});
  listeners.get("storage")({key:"opossum:workspace-selection-signal",newValue:JSON.stringify({phase:"changed",nonce:"test"})});
  listeners.get("storage")({key:"unrelated",newValue:'{"phase":"changed"}'});
  listeners.get("storage")({key:"opossum:workspace-selection-signal",newValue:"bad JSON"});
  listeners.get("opossum:workspace-selection")({detail:"unknown"});
  a.deepEqual(events,["changing","changed"]);no();a.equal(listeners.size,0);
 }finally{if(old===undefined)delete globalThis.window;else globalThis.window=old}
});
