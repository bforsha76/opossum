"use strict";
/*
 * OPSM FIN.2C — standalone synthetic reference contracts (Node 24).
 * No imports from the application, no DB, no network, no filesystem writes.
 * BigInt internally; decimal strings at public financial boundaries.
 * Not an inventory service, accounting engine, or authorization provider.
 */
const assert = require("node:assert/strict");
const {createHash} = require("node:crypto");
const Q = 1000000n, CENT = 100n, PRODUCT_PER_CENT = 10000000000n;
const MAX_MONEY = 10n ** 38n - 1n; // NUMERIC(38,2) minor units
const MAX_QTY = 10n ** 20n - 1n; // NUMERIC(20,6) scaled integer
function invariant(ok, message) { if(!ok) throw new Error(message); }
function decimal(value, scale, precision, signed=false) {
  invariant(typeof value==="string" && value.length<=precision+2, "decimal must be bounded text");
  const re=new RegExp("^"+(signed?"-?":"")+"(?:0|[1-9][0-9]*)(?:\\.[0-9]{1,"+scale+"})?$");
  invariant(re.test(value),"invalid decimal syntax or scale");
  let neg=value.startsWith("-"), [whole,frac=""]=(neg?value.slice(1):value).split(".");
  let n=BigInt(whole)*10n**BigInt(scale)+BigInt(frac.padEnd(scale,"0")||"0");
  invariant(n<10n**BigInt(precision),"decimal overflow");
  return neg?-n:n;
}
const qty=v=>decimal(v,6,20);
const rate=v=>decimal(v,6,20);
const poRate=v=>decimal(v,2,14);
const laborRate=v=>decimal(v,2,12);
const cents=(v,signed=true)=>decimal(v,2,38,signed);
function format(n,scale) {
  invariant(typeof n==="bigint","internal exact integer required");
  const sign=n<0n?"-":"", s=(n<0n?-n:n).toString().padStart(scale+1,"0");
  return sign+s.slice(0,-scale)+"."+s.slice(-scale);
}
const money=n=>{invariant(n>=-MAX_MONEY&&n<=MAX_MONEY,"money overflow");return format(n,2)};
const quantity=n=>{invariant(n>=0n&&n<=MAX_QTY,"quantity overflow");return format(n,6)};
function roundRatio(n,d) {
  invariant(typeof n==="bigint"&&typeof d==="bigint"&&d>0n,"invalid exact ratio");
  const a=n<0n?-n:n, r=(a*2n+d)/(2n*d);
  return n<0n?-r:r;
}
const settle=product=>roundRatio(product,PRODUCT_PER_CENT);
function exactProduct(quantityText,rateText) {
  const p=qty(quantityText)*rate(rateText);
  return {extended:format(p,12),settledUsd:money(settle(p))};
}
function id(v){invariant(typeof v==="string"&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$/.test(v),"invalid stable identifier");return v;}
function usd(v){invariant(v==="USD","unsupported or absent currency");return v}
function time(v){invariant(typeof v==="string"&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v,"invalid UTC timestamp");return v}
const sum=a=>a.reduce((x,y)=>x+y,0n);
const sorted=(a,b)=>a<b?-1:a>b?1:0;
const uniq=(a,msg="duplicate identity")=>invariant(new Set(a).size===a.length,msg);
function metric(known, complete, issues=[]) {
  invariant(typeof known==="bigint" && typeof complete==="boolean","invalid metric");
  if(complete) return {state:"complete",amount:money(known),currency:"USD"};
  invariant(Array.isArray(issues)&&issues.length>0&&issues.every(x=>typeof x==="string"&&x.length>0),"partial metric requires issues");
  return {state:"partial",knownSubtotal:money(known),currency:"USD",issues:[...new Set(issues)]};
}
function unavailable(...issues){return {state:"unavailable",currency:"USD",issues:[...new Set(issues)]};}
function metricValue(m){
  invariant(m&&typeof m==="object","missing metric");usd(m.currency);
  if(m.state==="complete"){invariant(!Object.hasOwn(m,"knownSubtotal"),"ambiguous metric");return cents(m.amount);}
  if(m.state==="partial"){invariant(!Object.hasOwn(m,"amount"),"ambiguous partial metric");cents(m.knownSubtotal);invariant(Array.isArray(m.issues)&&m.issues.length,"partial metric requires issues");return null;}
  invariant(m.state==="unavailable"&&!Object.hasOwn(m,"amount")&&Array.isArray(m.issues)&&m.issues.length,"invalid metric state");return null;
}
const complete=v=>metric(cents(v),true);
function apportioned(total, weights) {
  invariant(typeof total==="bigint"&&total>=-MAX_MONEY&&total<=MAX_MONEY,"invalid settlement amount");
  invariant(Array.isArray(weights)&&weights.length>0&&weights.length<=10000,"invalid allocation size");
  const keys=weights.map(w=>{invariant(typeof w.id==="string"&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(w.id),"invalid allocation identity");return w.id});uniq(keys);
  const denom=sum(weights.map(w=>{invariant(typeof w.weight==="bigint"&&w.weight>=0n,"invalid weight");return w.weight;}));
  invariant(denom>0n,"zero total allocation weight");
  const sign=total<0n?-1n:1n, a=total*sign;
  const rows=weights.map(w=>({id:w.id,n:a*w.weight/denom,r:a*w.weight%denom}));
  let rest=a-sum(rows.map(r=>r.n));
  rows.sort((x,y)=>x.r===y.r?sorted(x.id,y.id):x.r>y.r?-1:1);
  for(let i=0;rest>0n;i++,rest--)rows[i].n++;
  return rows.sort((x,y)=>sorted(x.id,y.id)).map(r=>({id:r.id,amount:money(r.n*sign)}));
}
function allocateUsd(amount,weights){return apportioned(cents(amount),weights.map(w=>({id:w.id,weight:qty(w.quantity)})))}
function canonical(x){
  if(x===null||typeof x==="string"||typeof x==="boolean")return JSON.stringify(x);
  if(typeof x==="number"){invariant(Number.isSafeInteger(x),"non-integer command number");return String(x);}
  if(Array.isArray(x))return "["+x.map(canonical).join(",")+"]";
  invariant(typeof x==="object"&&Object.getPrototypeOf(x)===Object.prototype,"invalid command object");
  return "{"+Object.keys(x).sort(sorted).map(k=>JSON.stringify(k)+":"+canonical(x[k])).join(",")+"}";
}
const digest=x=>createHash("sha256").update(canonical(x)).digest("hex");
function fields(obj,required,optional=[]){
 invariant(obj&&typeof obj==="object"&&!Array.isArray(obj)&&Object.getPrototypeOf(obj)===Object.prototype,"invalid record");
 invariant(required.every(k=>Object.hasOwn(obj,k))&&Object.keys(obj).every(k=>required.includes(k)||optional.includes(k)),"missing or unexpected contract fields");
}
function positive(v){const n=qty(v);invariant(n>0n,"quantity must be positive");return n}
function requestGuard(c,workspace,version,requests,lastAt){
 fields(c,["type","workspaceId","requestId","expectedVersion","at","payload"]);
 invariant(id(c.workspaceId)===workspace,"workspace mismatch");id(c.requestId);time(c.at);
 invariant(Number.isSafeInteger(c.expectedVersion)&&c.expectedVersion>=0,"invalid expected version");
 const hash=digest(c),prior=requests.get(c.requestId);
 if(prior){invariant(prior.hash===hash,"request replay content mismatch");return {hash,replay:structuredClone(prior.result)};}
 invariant(c.expectedVersion===version,"stale expected version");
 invariant(lastAt===null||c.at>=lastAt,"backdated event not supported in activation model");
 return {hash,replay:null};
}

// In-memory material reference model. State mutation commits only after all checks.
// Each engine instance represents a single authorized workspace/activation policy.
function materialLedger({workspaceId,balances}){
 id(workspaceId);invariant(Array.isArray(balances)&&balances.length>0,"balances required");
 const balanceMap=new Map();
 for(const b of balances){fields(b,["id","itemId","unitId","locationId","lotId"]);id(b.id);id(b.itemId);id(b.unitId);id(b.locationId);if(b.lotId!==null)id(b.lotId);
  invariant(!balanceMap.has(b.id),"duplicate balance");balanceMap.set(b.id,structuredClone(b));}
 uniq(balances.map(b=>JSON.stringify([b.itemId,b.unitId,b.locationId,b.lotId])),"duplicate physical balance key");
 let version=0,lastAt=null, state={origins:new Map(),positions:new Map(),issues:new Map(),returns:new Map(),transfers:new Map(),opened:new Set()}, requests=new Map();
 const balance=(bid)=>{id(bid);const b=balanceMap.get(bid);invariant(b,"unknown balance");return b};
 const pos=(s,bid)=>{if(!s.positions.has(bid))s.positions.set(bid,new Map());return s.positions.get(bid)};
 function put(s,bid,origin,n){const m=pos(s,bid),next=(m.get(origin)||0n)+n;invariant(next>=0n&&next<=MAX_QTY,"layer position out of bounds");if(next===0n)m.delete(origin);else m.set(origin,next);}
 function checkBalance(s,bid){invariant(sum([...pos(s,bid).values()])<=MAX_QTY,"balance quantity overflow")}
 function consume(s,bid,amount,eligible,explicit){
  const m=pos(s,bid);
  if(eligible!==undefined){invariant(Array.isArray(eligible),"invalid eligibility");eligible.forEach(id);uniq(eligible);for(const x of eligible)invariant(m.has(x),"ineligible or missing layer");}
  const allowed=eligible===undefined?new Set(m.keys()):new Set(eligible);
  const out=[];
  if(explicit!==undefined){
   invariant(Array.isArray(explicit)&&explicit.length>0,"explicit slices required");uniq(explicit.map(x=>id(x.originId)));
   let total=0n;for(const a of explicit){fields(a,["originId","quantity"]);const n=positive(a.quantity);invariant(allowed.has(a.originId)&&(m.get(a.originId)||0n)>=n,"explicit origin unavailable");out.push({origin:a.originId,quantity:n});total+=n}
   invariant(total===amount,"explicit issue quantity mismatch");
  }else{
   let remain=amount;const ids=[...allowed].sort((a,b)=>{let x=s.origins.get(a),y=s.origins.get(b);return sorted(x.at,y.at)||sorted(a,b)});
   for(const origin of ids){if(remain===0n)break;let n=m.get(origin)<remain?m.get(origin):remain;if(n>0n){out.push({origin,quantity:n});remain-=n;}}
   invariant(remain===0n,"insufficient eligible layer quantity");
  }
  for(const a of out){put(s,bid,a.origin,-a.quantity);a.rate=s.origins.get(a.origin).rate;}
  return out;
 }
 function issueView(s,issueId){
  const x=s.issues.get(id(issueId));invariant(x,"unknown issue");
  const knownOriginal=sum(x.slices.map(a=>a.rate===null?0n:a.quantity*a.rate));
  const knownReturned=sum(x.slices.map(a=>a.rate===null?0n:a.returned*a.rate));
  const unknownOriginal=sum(x.slices.filter(a=>a.rate===null).map(a=>a.quantity));
  const unknownRemaining=sum(x.slices.filter(a=>a.rate===null).map(a=>a.quantity-a.returned));
  return {issueId,projectId:x.projectId,original:metric(settle(knownOriginal),unknownOriginal===0n,["unknown-material-rate"]),
   returnedKnownUsd:money(settle(knownReturned)),net:metric(settle(knownOriginal)-settle(knownReturned),unknownRemaining===0n,["unknown-material-rate"]),
   unknownRemainingQuantity:quantity(unknownRemaining),
   slices:x.slices.map((a,i)=>({sliceId:String(i+1),originId:a.origin,quantity:quantity(a.quantity),returnedQuantity:quantity(a.returned),unitCostUsd:a.rate===null?null:format(a.rate,6)}))};
 }
 function snapshot(){
  return {workspaceId,version,balances:[...balanceMap.keys()].sort(sorted).map(bid=>({balanceId:bid,quantity:quantity(sum([...(state.positions.get(bid)||new Map()).values()])),layers:[...(state.positions.get(bid)||new Map())].sort((a,b)=>sorted(a[0],b[0])).map(([origin,n])=>({originId:origin,quantity:quantity(n),unitCostUsd:state.origins.get(origin).rate===null?null:format(state.origins.get(origin).rate,6)}))})),
   issues:[...state.issues.keys()].sort(sorted).map(k=>issueView(state,k))};
 }
 function apply(c){
  const g=requestGuard(c,workspaceId,version,requests,lastAt);if(g.replay)return {...g.replay,replayed:true};
  const s=structuredClone(state), p=c.payload;let detail;
  if(c.type==="receipt"||c.type==="opening"){
   fields(p,["originId","balanceId","quantity","unitCostUsd","currency"]);id(p.originId);balance(p.balanceId);usd(p.currency);
   invariant(!s.origins.has(p.originId),"duplicate origin identity");const n=positive(p.quantity);
   if(c.type==="opening"){invariant(p.unitCostUsd===null,"opening stock cannot invent valuation");invariant(!s.opened.has(p.balanceId)&&!s.positions.has(p.balanceId),"opening requires unused balance");s.opened.add(p.balanceId);}
   const r=p.unitCostUsd===null?null:rate(p.unitCostUsd);
   s.origins.set(p.originId,{at:c.at,rate:r,originQuantity:n});put(s,p.balanceId,p.originId,n);checkBalance(s,p.balanceId);
   detail={originId:p.originId,quantity:quantity(n),valuation:metric(r===null?0n:settle(n*r),r!==null,["unknown-material-rate"])};
  }else if(c.type==="issue"){
   fields(p,["issueId","projectId","balanceId","quantity"],["eligibleOriginIds","explicitSlices"]);
   id(p.issueId);id(p.projectId);balance(p.balanceId);invariant(!s.issues.has(p.issueId),"duplicate issue identity");
   const slices=consume(s,p.balanceId,positive(p.quantity),p.eligibleOriginIds,p.explicitSlices).map(a=>({...a,returned:0n}));
   s.issues.set(p.issueId,{projectId:p.projectId,balanceId:p.balanceId,slices});detail=issueView(s,p.issueId);
  }else if(c.type==="transfer"){
   fields(p,["transferId","fromBalanceId","toBalanceId","quantity"],["eligibleOriginIds","explicitSlices"]);
   id(p.transferId);invariant(!s.transfers.has(p.transferId),"duplicate transfer identity");
   let a=balance(p.fromBalanceId),b=balance(p.toBalanceId);
   invariant(a.id!==b.id&&a.locationId!==b.locationId&&a.itemId===b.itemId&&a.unitId===b.unitId&&a.lotId===b.lotId,"incompatible transfer balances");
   const slices=consume(s,a.id,positive(p.quantity),p.eligibleOriginIds,p.explicitSlices);
   for(const x of slices)put(s,b.id,x.origin,x.quantity);checkBalance(s,b.id);s.transfers.set(p.transferId,{from:a.id,to:b.id,slices});
   detail={transferId:p.transferId,quantity:quantity(sum(slices.map(a=>a.quantity))),projectCost:null};
  }else if(c.type==="return"){
   fields(p,["returnId","issueId","projectId","destinationBalanceId","quantity"],["explicitSlices"]);
   id(p.returnId);id(p.issueId);id(p.projectId);invariant(!s.returns.has(p.returnId),"duplicate return identity");
   const x=s.issues.get(p.issueId);invariant(x&&x.projectId===p.projectId,"issue/project mismatch");
   const a=balance(x.balanceId),b=balance(p.destinationBalanceId);
   invariant(a.itemId===b.itemId&&a.unitId===b.unitId&&a.lotId===b.lotId,"incompatible return balance");
   const n=positive(p.quantity), before=sum(x.slices.map(a=>a.rate===null?0n:a.returned*a.rate));
   const plan=[];
   if(p.explicitSlices!==undefined){
    invariant(Array.isArray(p.explicitSlices)&&p.explicitSlices.length>0,"invalid return slices");uniq(p.explicitSlices.map(a=>id(a.sliceId)));
    for(const z of p.explicitSlices){fields(z,["sliceId","quantity"]);invariant(/^[1-9][0-9]{0,5}$/.test(z.sliceId),"invalid slice index");const i=Number(z.sliceId)-1,k=positive(z.quantity),sl=x.slices[i];invariant(sl&&k<=sl.quantity-sl.returned,"return exceeds original slice");plan.push({i,k});}
    invariant(sum(plan.map(a=>a.k))===n,"return slice quantity mismatch");
   }else{
    let left=n;for(let i=0;i<x.slices.length&&left>0n;i++){const a=x.slices[i],available=a.quantity-a.returned,k=available<left?available:left;if(k>0n){plan.push({i,k});left-=k}}
    invariant(left===0n,"return exceeds original issue");
   }
   let unknown=0n;for(const {i,k} of plan){const a=x.slices[i];a.returned+=k;put(s,b.id,a.origin,k);if(a.rate===null)unknown+=k}
   checkBalance(s,b.id);const after=sum(x.slices.map(a=>a.rate===null?0n:a.returned*a.rate));
   s.returns.set(p.returnId,{issueId:p.issueId,plan,destination:b.id});detail={returnId:p.returnId,credit:metric(settle(after)-settle(before),unknown===0n,["unknown-original-rate"]),issue:issueView(s,p.issueId)};
  }else invariant(false,"unsupported material operation; reversal/adjustment integration deferred");
  // Every acquisition origin is conserved across physical positions plus net issued quantity.
  for(const [origin,o] of s.origins){
   let onHand=0n,used=0n;for(const m of s.positions.values())onHand+=m.get(origin)||0n;
   for(const i of s.issues.values())for(const a of i.slices)if(a.origin===origin)used+=a.quantity-a.returned;
   invariant(onHand+used===o.originQuantity,"origin conservation failure");
  }
  const nextVersion=version+1,result={version:nextVersion,replayed:false,detail};
  state=s;version=nextVersion;lastAt=c.at;requests.set(c.requestId,{hash:g.hash,result:structuredClone(result)});
  return structuredClone(result);
 }
 return Object.freeze({apply,snapshot,issue:id=>issueView(state,id)});
}

// Purchased quantity exposure only. Actual cost must come from validated material issue slices.
function purchaseLine(spec){
 spec=structuredClone(spec);
 fields(spec,["workspaceId","orderId","itemId","unitId","currency","orderedQuantity","unitCostUsd","mode","headerProjectId","jobTags","allocations"]);
 const {workspaceId}=spec;id(workspaceId);id(spec.orderId);id(spec.itemId);id(spec.unitId);usd(spec.currency);
 const ordered=positive(spec.orderedQuantity),price=spec.unitCostUsd===null?null:poRate(spec.unitCostUsd);
 invariant(Array.isArray(spec.jobTags)&&Array.isArray(spec.allocations),"invalid allocation lists");spec.jobTags.forEach(id);uniq(spec.jobTags);
 invariant(["single","shared","general"].includes(spec.mode),"unsupported attribution mode");
 let allocations=[];
 if(spec.mode==="single"){
  id(spec.headerProjectId);invariant(spec.allocations.length===0&&spec.jobTags.every(x=>x===spec.headerProjectId),"conflicting single-job attribution");allocations=[{projectId:spec.headerProjectId,n:ordered}];
 }else{
  invariant(spec.headerProjectId===null,"conflicting header attribution");
  if(spec.mode==="general")invariant(spec.allocations.length===0&&spec.jobTags.length===0,"general stock has project tags");
  else {
   if(spec.allocations.length===0&&spec.jobTags.length>0)return {state:"unavailable",issues:["tag-only-attribution"]};
   invariant(spec.allocations.length>0,"shared allocations required");
   allocations=spec.allocations.map(x=>{fields(x,["projectId","quantity"]);return {projectId:id(x.projectId),n:positive(x.quantity)}});uniq(allocations.map(x=>x.projectId));
   if(spec.jobTags.some(t=>!allocations.some(a=>a.projectId===t)))return {state:"unavailable",issues:["unallocated-job-tag"]};
  }
 }
 const allocated=sum(allocations.map(x=>x.n));invariant(allocated<=ordered,"allocation exceeds order");
 const initial=allocations.map(a=>({...a,received:0n,consumed:0n,cancelled:0n,released:0n}));
 if(allocated<ordered)initial.push({projectId:null,n:ordered-allocated,received:0n,consumed:0n,cancelled:0n,released:0n});
 let rows=initial,version=0,lastAt=null,requests=new Map();
 function view(rs=rows,v=version){
  const key=r=>r.projectId===null?"general":"project:"+r.projectId;
  const shares=price===null?null:new Map(apportioned(roundRatio(ordered*price,Q),rs.map(r=>({id:key(r),weight:r.n}))).map(a=>[a.id,a.amount]));
  return {state:"available",workspaceId,orderId:spec.orderId,itemId:spec.itemId,unitId:spec.unitId,version:v,orderedQuantity:quantity(ordered),lineOriginalUsd:price===null?null:money(roundRatio(ordered*price,Q)),
   allocations:rs.map(r=>{const open=r.n-r.received-r.cancelled,assigned=r.received-r.consumed-r.released;
    const share=shares===null?null:shares.get(key(r));
    // Pin the line's rounded allocation share before distributing lifecycle buckets.
    const buckets=share===null?null:new Map(apportioned(cents(share),[{id:"open",weight:open},{id:"assigned",weight:assigned},{id:"consumed",weight:r.consumed},{id:"cancelled",weight:r.cancelled},{id:"released",weight:r.released}]).map(a=>[a.id,a.amount]));
    return {projectId:r.projectId,orderedQuantity:quantity(r.n),openQuantity:quantity(open),receivedQuantity:quantity(r.received),assignedUnusedQuantity:quantity(assigned),consumedQuantity:quantity(r.consumed),cancelledQuantity:quantity(r.cancelled),releasedQuantity:quantity(r.released),
     openExpectedUsd:buckets===null?null:buckets.get("open"),assignedExpectedUsd:buckets===null?null:buckets.get("assigned"),settledOriginalShareUsd:share};
   })};
 }
 function apply(c){
  const g=requestGuard(c,workspaceId,version,requests,lastAt);if(g.replay)return {...g.replay,replayed:true};
  const p=c.payload;fields(p,["unitId","entries"],c.type==="receipt"?["verifiedRateUsd"]:[]);
  invariant(p.unitId===spec.unitId,"purchase unit mismatch");invariant(Array.isArray(p.entries)&&p.entries.length>0,"entries required");
  uniq(p.entries.map(e=>e.projectId===null?"general":"project:"+id(e.projectId)));
  if(c.type==="receipt"){invariant(Object.hasOwn(p,"verifiedRateUsd"),"receipt price basis required");const rr=p.verifiedRateUsd===null?null:poRate(p.verifiedRateUsd);invariant(rr===price,"receipt price mismatch; reconcile source before projection");}
  const draft=structuredClone(rows);
  for(const e of p.entries){fields(e,["projectId","quantity"]);const r=draft.find(a=>a.projectId===e.projectId);invariant(r,"unapproved project allocation");const n=positive(e.quantity);
   if(c.type==="receipt"){invariant(n<=r.n-r.received-r.cancelled,"receipt exceeds approved open quantity");r.received+=n}
   else if(c.type==="issue"){invariant(r.projectId!==null&&n<=r.received-r.consumed-r.released,"issue exceeds assigned received quantity");r.consumed+=n}
   else if(c.type==="return-assigned"||c.type==="return-general"){invariant(r.projectId!==null&&n<=r.consumed,"return exceeds attributed consumption");r.consumed-=n;if(c.type==="return-general")r.released+=n}
   else if(c.type==="cancel"){invariant(n<=r.n-r.received-r.cancelled,"cancel exceeds open quantity");r.cancelled+=n}
   else if(c.type==="release"){invariant(r.projectId!==null&&n<=r.received-r.consumed-r.released,"release exceeds unused assigned stock");r.released+=n}
   else invariant(false,"unsupported purchase exposure operation");
  }
  for(const r of draft)invariant(r.received+r.cancelled<=r.n&&r.consumed+r.released<=r.received,"purchase quantity conservation failure");
  const result={...view(draft,version+1),replayed:false};rows=draft;version++;lastAt=c.at;requests.set(c.requestId,{hash:g.hash,result:structuredClone(result)});return structuredClone(result);
 }
 return Object.freeze({state:"available",snapshot:()=>view(),apply});
}

// Complete accepted source history supplied by an adapter. No database reads.
function commercialProjection(input){
 fields(input,["workspaceId","projectId","currency","coverageComplete","projectValue","awards","changes","materialRevisions"]);
 id(input.workspaceId);id(input.projectId);usd(input.currency);
 invariant(typeof input.coverageComplete==="boolean","coverage flag required");
 invariant([input.awards,input.changes,input.materialRevisions].every(Array.isArray),"source arrays required");
 if(!input.coverageComplete||input.awards.length===0)return {originalContract:unavailable("award-history-unavailable"),currentContract:unavailable("award-history-unavailable"),originalDirectBudget:unavailable("award-history-unavailable"),currentDirectBudget:unavailable("award-history-unavailable"),originalOverheadBudget:unavailable("award-history-unavailable"),originalBurdenedBudget:unavailable("award-history-unavailable")};
 const awards=input.awards;uniq(awards.map(a=>id(a.estimateId)));
 let sell=0n,direct=0n,overhead=0n,burdened=0n;
 for(const a of awards){fields(a,["estimateId","revision","estimatedPrice","directCost","overheadCost","totalCost"]);id(a.revision);const v=cents(a.estimatedPrice,false),d=cents(a.directCost,false),o=cents(a.overheadCost,false),t=cents(a.totalCost,false);invariant(d+o===t,"award budget mismatch");sell+=v;direct+=d;overhead+=o;burdened+=t;}
 const groups=new Map(), validTransitions={draft:["draft","submitted","cancelled"],submitted:["approved","declined","cancelled"],approved:["implemented"],declined:[],cancelled:[],implemented:[]};
 for(const c of input.changes){fields(c,["number","seq","state","price","materials","labor","otherCost","markupPct"]);id(c.number);invariant(Number.isSafeInteger(c.seq)&&c.seq>0,"invalid change sequence");invariant(Object.hasOwn(validTransitions,c.state),"invalid change state");
   const cost=cents(c.materials)+cents(c.labor)+cents(c.otherCost),markup=decimal(c.markupPct,2,6);
   invariant(markup<=100000n,"markup exceeds bound");invariant(roundRatio(cost*(10000n+markup),10000n)===cents(c.price),"change price mismatch");
   if(!groups.has(c.number))groups.set(c.number,[]);groups.get(c.number).push({...c,cost});
 }
 let sellDelta=0n,budgetDelta=0n;
 const approved=new Set();
 for(const [num,events] of groups){events.sort((a,b)=>a.seq-b.seq);invariant(events[0].state==="draft","change history lacks draft");for(let i=0;i<events.length;i++){invariant(events[i].seq===i+1,"duplicate or missing change sequence");if(i)invariant(validTransitions[events[i-1].state].includes(events[i].state),"illegal change transition");if(events[i].state==="implemented"){const p=events[i-1];invariant(["price","materials","labor","otherCost","markupPct"].every(k=>cents(events[i][k])===cents(p[k])),"implemented change altered approved amounts");}}
  const last=events.at(-1);if(["approved","implemented"].includes(last.state)){approved.add(num);sellDelta+=cents(last.price);budgetDelta+=last.cost}
 }
 let extra=0n,budgetIssues=[];uniq(input.materialRevisions.map(x=>id(x.id)));
 for(const r of input.materialRevisions){fields(r,["id","estimateId","extendedCost","changeNumber","approved"]);invariant(awards.some(a=>a.estimateId===r.estimateId),"unlinked award revision");invariant(typeof r.approved==="boolean","approval required");const cost=cents(r.extendedCost,false);if(!r.approved)continue;if(r.changeNumber!==null){id(r.changeNumber);if(!approved.has(r.changeNumber)||cost!==0n)budgetIssues.push("ambiguous-change-material-cost");}else extra+=cost;}
 const current=sell+sellDelta,budget=direct+budgetDelta+extra;
 const value=input.projectValue===null?null:cents(input.projectValue,false);
 return {originalContract:metric(sell,true),currentContract:current<0n||value!==current?unavailable(value===null?"project-value-missing":"contract-reconciliation-mismatch"):metric(current,true),
  originalDirectBudget:metric(direct,true),originalOverheadBudget:metric(overhead,true),originalBurdenedBudget:metric(burdened,true),
  currentDirectBudget:budget<0n?unavailable("negative-direct-budget"):metric(budget,budgetIssues.length===0,budgetIssues)};
}

// Historical workspace internal rates; seconds exact; aggregate settlement once.
function reviewedLabor({workspaceId,projectId,currency,coverageComplete,rates,shifts}){
 id(workspaceId);id(projectId);usd(currency);invariant(typeof coverageComplete==="boolean","coverage flag required");invariant(Array.isArray(rates)&&Array.isArray(shifts),"rate/shift arrays required");
 uniq(rates.map(r=>id(r.version)));uniq(shifts.map(s=>id(s.id)));
 const history=rates.map(r=>{fields(r,["workspaceId","version","effectiveAt","hourlyRateUsd"]);invariant(r.workspaceId===workspaceId,"labor rate scope mismatch");invariant(/^[1-9][0-9]{0,18}$/.test(r.version)&&BigInt(r.version)<=9223372036854775807n,"invalid rate version");return {...r,at:time(r.effectiveAt),price:laborRate(r.hourlyRateUsd)}}).sort((a,b)=>sorted(a.at,b.at)||(BigInt(a.version)<BigInt(b.version)?-1:1));
 let knownNumerator=0n,knownSeconds=0n,unpricedSeconds=0n,open=0,unreviewed=0;const processTotals=new Map();
 const issues=coverageComplete?[]:["source-coverage-incomplete"];
 for(const s of shifts){fields(s,["id","workspaceId","projectId","clockIn","clockOut","reviewedAt","processes"]);invariant(s.workspaceId===workspaceId&&s.projectId===projectId,"labor scope mismatch");time(s.clockIn);invariant(Array.isArray(s.processes),"process allocations required");
  if(s.clockOut===null){invariant(s.reviewedAt===null,"reviewed open shift");open++;continue;}
  time(s.clockOut);invariant(s.clockOut>=s.clockIn,"negative shift");
  if(s.reviewedAt===null){unreviewed++;continue;}
  time(s.reviewedAt);invariant(s.reviewedAt>=s.clockOut,"review before clock-out");
  uniq(s.processes.map(p=>id(p.id)));
  const duration=BigInt(Math.floor((Date.parse(s.clockOut)-Date.parse(s.clockIn))/1000));
  const seconds=sum(s.processes.map(p=>{fields(p,["id","seconds"]);invariant(typeof p.seconds==="string"&&/^[1-9][0-9]{0,18}$/.test(p.seconds),"invalid process seconds");return BigInt(p.seconds)}));
  invariant(seconds===duration,"reviewed process allocation does not equal shift");
  const r=history.filter(r=>r.at<=s.clockIn).at(-1);
  if(!r){unpricedSeconds+=seconds;}else{knownSeconds+=seconds;knownNumerator+=seconds*r.price;}
  for(const p of s.processes){const old=processTotals.get(p.id)||{known:0n,unknown:0n};const n=BigInt(p.seconds);if(r)old.known+=n*r.price;else old.unknown+=n;processTotals.set(p.id,old);}

 }
 if(unpricedSeconds>0n)issues.push("missing-historical-labor-rate");if(open)issues.push("open-shifts");if(unreviewed)issues.push("unreviewed-shifts");
 const settled=roundRatio(knownNumerator,3600n);
 const apport=knownNumerator===0n?new Map():new Map(apportioned(settled,[...processTotals].map(([id,p])=>({id,weight:p.known}))).map(a=>[a.id,a.amount]));
 return {cost:metric(settled,issues.length===0,issues),knownSeconds:knownSeconds.toString(),unpricedSeconds:unpricedSeconds.toString(),openShifts:open,unreviewedShifts:unreviewed,
  processes:[...processTotals].sort((a,b)=>sorted(a[0],b[0])).map(([id,p])=>{const why=[...(!coverageComplete?["source-coverage-incomplete"]:[]),...(open||unreviewed?["pending-shifts"]:[]),...(p.unknown>0n?["missing-historical-labor-rate"]:[])];return {processId:id,cost:metric(apport.has(id)?cents(apport.get(id)):0n,why.length===0,why)};})};

}
function profitability({currency,contract,budget,actual,commitment,additionalETC}){
 usd(currency);const v=metricValue(contract),b=metricValue(budget),a=metricValue(actual),c=metricValue(commitment),u=metricValue(additionalETC);
 invariant(v===null||v>=0n,"negative contract");invariant(b===null||b>=0n,"negative budget");invariant(c===null||c>=0n,"negative commitment");invariant(u===null||u>=0n,"negative ETC");
 const e=[a,c,u].some(x=>x===null)?null:a+c+u,profit=e===null||v===null?null:v-e;
 return {eac:e===null?unavailable("incomplete-cost-input"):metric(e,true),
  grossProfit:profit===null?unavailable("incomplete-profit-input"):metric(profit,true),
  marginPct:profit===null||v<=0n?null:format(roundRatio(profit*1000000n,v),4),
  favorableCostVariance:e===null||b===null?unavailable("incomplete-variance-input"):metric(b-e,true)};
}
// Pure authorization *contract* — context must originate from verified server session.
// NOT authentication, role discovery, or database row authorization.
function assertFinanceScope(context,request){
 invariant(context&&context.authenticated===true&&id(context.workspaceId)===id(request.workspaceId),"unauthorized workspace");
 invariant(["owner","admin","manager"].includes(context.role),"unauthorized finance role");
 invariant(["portfolio","project","labor-detail","adjustment"].includes(request.action),"unknown capability");
 if(request.action==="portfolio"||request.action==="adjustment"||request.action==="labor-detail")invariant(["owner","admin"].includes(context.role),"restricted finance capability");
 if(request.action==="project"||request.action==="labor-detail"||request.action==="adjustment"){
  id(request.projectId);invariant(Array.isArray(context.allowedProjectIds)&&context.allowedProjectIds.includes(request.projectId),"unauthorized project");
 }
 return true;
}

// Portfolio explicitly reports a complete eligible cohort, not a partial business total.
function portfolioProjection(context,rows){
 assertFinanceScope(context,{workspaceId:context.workspaceId,action:"portfolio"});
 invariant(Array.isArray(rows),"portfolio rows required");uniq(rows.map(r=>id(r.projectId)));
 const completeRows=[];for(const r of rows){
  assertFinanceScope(context,{workspaceId:r.workspaceId,projectId:r.projectId,action:"project"});usd(r.currency);
  const x=profitability(r);if([r.contract,r.budget,r.actual,r.commitment,r.additionalETC,x.eac,x.grossProfit].every(m=>m.state==="complete"))completeRows.push({...r,...x});
 }
 if(!completeRows.length)return {completeCount:0,totalCount:rows.length,scope:"complete-eligible-cohort",contract:unavailable("no-complete-jobs"),eac:unavailable("no-complete-jobs"),grossProfit:unavailable("no-complete-jobs"),marginPct:null};
 const contract=sum(completeRows.map(r=>cents(r.contract.amount))),eac=sum(completeRows.map(r=>cents(r.eac.amount))),profit=sum(completeRows.map(r=>cents(r.grossProfit.amount)));
 return {completeCount:completeRows.length,totalCount:rows.length,scope:"complete-eligible-cohort",contract:metric(contract,true),eac:metric(eac,true),grossProfit:metric(profit,true),marginPct:contract>0n?format(roundRatio(profit*1000000n,contract),4):null};
}
module.exports=Object.freeze({decimal,format,roundRatio,exactProduct,allocateUsd,complete,metric,unavailable,materialLedger,purchaseLine,commercialProjection,reviewedLabor,profitability,assertFinanceScope,portfolioProjection});
if(require.main===module){
 console.log("OPSM FIN.2C canonical contracts — import this module from the offline regression runner.");
}
