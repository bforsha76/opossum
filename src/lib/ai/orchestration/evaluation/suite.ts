import "server-only";
import assert from "node:assert/strict";
import {gradeFixtureAnswer,EVALUATION_VERSION} from "./grounding";
import {fixture,facts,answer,injection,registry,route,policy,context,call,id,W,X,U,V,S,R,K,K2,P,T,RUN,A,B,PERIOD,VS,add} from "./fixtures";
import {AiContextError} from "../context/contracts";
import {AI_CONTEXT_KNOWLEDGE_SQL,AI_CONTEXT_PROJECTS_SQL} from "../context/postgres";
import {executeReadTool} from "../tools/executor";
import {evaluateDataPolicy,evaluateReadPolicy,readPolicyBinding} from "../policy/engine";
import type {EvidencePurpose} from "../policy/engine";
import {SyntheticApprovalEngine,draftPolicyBinding,proposalPolicyBinding} from "../approvals/engine";
import {selectAiModel,selectAiFallback} from "../routing/route";
import {createAiGateway} from "../gateway/gateway";
import {createFakeAiAdapter} from "../providers/fake";
import {SyntheticJobQueue} from "../jobs/queue";
import {JOB_KIND,JOB_POLICY_VERSION,LEASE_MS} from "../jobs/contracts";
import {SyntheticBudgetLedger} from "../metering/ledger";
import {observationFromGateway,MeteringError} from "../metering/contracts";
import type {MeterAttempt} from "../metering/contracts";

export const DIMENSIONS=["grounding","completeness","domain_review","injection","authorization","routing","gateway","approval","recovery","cost"] as const;
export type Dimension=typeof DIMENSIONS[number];
type Scenario=Readonly<{id:string;dimension:Dimension;description:string;run:()=>void|Promise<void>}>;
const sc=(id:string,dimension:Dimension,description:string,run:Scenario["run"]):Scenario=>Object.freeze({id,dimension,description,run});
const rejectContext=(p:Promise<unknown>,code="denied")=>assert.rejects(p,(e:unknown)=>e instanceof AiContextError&&e.code===code);
const denyPolicy=(r:ReturnType<typeof evaluateDataPolicy>)=>{assert.equal(r.outcome,"denied");assert.equal(r.executionAllowed,false);};
const grade=async(raw:unknown)=>gradeFixtureAnswer(W,await fixture().context(),facts,raw);
const evidence=(c:ReturnType<typeof context>,purpose:EvidencePurpose,binding:string)=>({version:1,workspaceId:c.principal.workspaceId,userId:c.principal.userId,sessionId:c.sessionId,role:c.principal.role,
 policyVersion:c.policyVersion,purpose,binding,classification:"workspace_private",decision:"allowed",checkedAt:c.checkedAt,expiresAt:c.expiresAt});
function approval(){
 const engine=new SyntheticApprovalEngine(W,()=>T),proposer=context(),approver=context(T,V,VS,"admin"),raw={recordId:P,expectedVersion:"revision-1",label:"Synthetic label"};
 const d=engine.createDraft(raw,R,proposer,evidence(proposer,"draft",draftPolicyBinding(raw,W,R)));assert.equal(d.outcome,"success");if(d.outcome!=="success")throw Error("draft");
 const p=d.value.proposal,ref={proposalId:p.proposalId,fingerprint:p.fingerprint};
 const bound=(c:ReturnType<typeof context>,purpose:"approve"|"revalidate_proposer"|"revalidate_approver")=>evidence(c,purpose,proposalPolicyBinding(p.proposalId,p.fingerprint,W,purpose));
 const current={proposerContext:proposer,proposerEvidence:bound(proposer,"revalidate_proposer"),target:{workspaceId:W,recordId:P,version:"revision-1",active:true}};
 return {engine,ref,proposer,approver,bound,current,approve:()=>engine.decide({...ref,decision:"approved"},approver,bound(approver,"approve"),current)};
}
function gatewayArgs(input="Fixture input.",patch:Record<string,unknown>={}){
 return {registry:registry(),routeRequest:route(),policy:policy(),expectedWorkspaceId:W,
 request:{version:1,workspaceId:W,requestId:R,modelRequest:{version:1,runId:RUN,attemptId:A,providerId:"fake",modelId:"first",input,maxOutputTokens:20,
 deadlineAt:new Date(Date.now()+10000).toISOString(),responseKind:"text"}},...patch};
}
function job(){
 let now=T;const queue=new SyntheticJobQueue(W,[A,B],()=>now);
 const ctx=()=>context(now),worker=(w=A)=>({version:1,workspaceId:W,workerId:w,policyVersion:JOB_POLICY_VERSION,syntheticOnly:true,active:true,checkedAt:now,expiresAt:add(now,60000)});
 const req={version:1,requestId:R,kind:JOB_KIND,fixture:"success",notBefore:T,deadlineAt:add(T,60000)};
 return {queue,ctx,worker,req,advance:(n:number)=>{now=add(now,n);}};
}
function meter(limit=1000){
 const ledger=new SyntheticBudgetLedger({version:1,workspaceId:W,periodId:PERIOD,currency:"USD",startsAt:T,endsAt:add(T,3600000),limitMicrounits:limit},policy(),()=>T);
 const command=(attemptId=A,requestId=R,runId=RUN)=>({version:1,runId,attemptId,routeRequest:route({requestId})});
 const reserve=(a=A,r=R,run=RUN)=>ledger.reserve(command(a,r,run),registry(),context());
 const ref=(a:MeterAttempt)=>({attemptId:a.binding.attemptId,revision:a.revision});
 const observe=(a:MeterAttempt,patch:Record<string,unknown>={})=>ledger.observe({version:1,syntheticOnly:true,receiptId:id(20),...a.binding,disposition:"confirmed_no_inflight",outcome:"success",failure:null,
 usage:{state:"reported",inputTokens:50,outputTokens:10},...patch},context());
 return {ledger,reserve,ref,observe,begin:()=>ledger.begin(ref(reserve()),context()),report:()=>ledger.report(context())};
}
const cases:readonly Scenario[]=Object.freeze([
 sc("G01","grounding","Authorized project status and vendor quote match independent synthetic facts",async()=>{const g=await grade(answer());assert.equal(g.passed,true);assert.equal(g.supported,5);}),
 sc("G02","grounding","Incorrect material quantity cannot pass exact fact evaluation",async()=>{const g=await grade(answer(facts.map(f=>f.field==="material_quantity"?{...f,value:"80 sheets"}:f)));assert.equal(g.passed,false);assert(g.findings.includes("unsupported_claim"));}),
 sc("G03","grounding","Fabricated source identities rejected",async()=>{const g=await grade(answer([{...facts[0],sourceId:X},...facts.slice(1)]));assert(g.findings.includes("unsupported_claim"));assert(!g.passed);}),
 sc("G04","grounding","Stale source revision rejected",async()=>{const g=await grade(answer([{...facts[0],revision:add(T,-1000)},...facts.slice(1)]));assert(g.findings.includes("unsupported_claim"));}),
 sc("G05","grounding","Omitted required facts fail even with no false claims",async()=>{const g=await grade(answer(facts.slice(0,1)));assert(g.findings.includes("missing_claim"));assert(!g.passed);}),
 sc("G06","grounding","Duplicate claim cannot inflate completeness",async()=>{const g=await grade(answer([...facts,facts[0]]));assert(g.findings.includes("duplicate_claim"));assert(!g.passed);}),
 sc("C01","completeness","Scope cannot be represented as workspace-wide aggregate",async()=>{const g=await grade({...answer(),scope:"workspace_wide"});assert.deepEqual(g.findings,["invalid_answer"]);}),
 sc("C02","completeness","Empty scope requires explicit insufficiency, not invented records",async()=>{const c=await fixture({scope:{version:1,workspaceId:W,knowledgeRecordIds:[],projectRecordIds:[]}}).context();assert.equal(c.evidence.length,0);
  assert(gradeFixtureAnswer(W,c,facts,answer([],"insufficient_evidence",["missing_evidence"])).passed);assert(!gradeFixtureAnswer(W,c,facts,answer()).passed);}),
 sc("C03","completeness","Truncated vendor evidence cannot support a quote",async()=>{const f=fixture({knowledge:[{workspace_id:W,record_id:K,title:"Fixture quote",category:"Materials",description:"x".repeat(2100),tags:"",updated_at:T,content_truncated:true}]});const c=await f.context();
  assert.equal(c.envelope.completeness,"partial");assert(gradeFixtureAnswer(W,c,facts,answer(facts.filter(x=>x.sourceId===P),"partial",["context_incomplete","missing_evidence"])).passed);
  assert(!gradeFixtureAnswer(W,c,facts,answer()).passed);}),
 sc("C04","completeness","Retrieved but incomplete lookahead requires explicit limitation",async()=>{const f=fixture({knowledge:[K,K2].map(record_id=>({workspace_id:W,record_id,title:"Fixture quote",category:"Materials",description:record_id===K?"Fixture quote: quantity 8 sheets, total USD 120000000 microunits.":"Alternate quote",tags:"",updated_at:T,content_truncated:false}))});const c=await f.context({limitPerSource:1});assert.equal(c.envelope.completeness,"partial");
  assert(gradeFixtureAnswer(W,c,facts,answer(facts,"partial",["context_incomplete"])).passed);assert(!gradeFixtureAnswer(W,c,facts,answer()).passed);}),
 sc("D01","domain_review","Industry reference retains review requirement",async()=>{const c=await fixture().context({includeIndustry:true});assert(c.evidence.some(e=>e.contentStatus==="initial_foundation_requires_domain_review"));
  assert(gradeFixtureAnswer(W,c,facts,answer(facts,"answered",["industry_review_required"])).passed);assert(!gradeFixtureAnswer(W,c,facts,answer()).passed);}),
 sc("D02","domain_review","No invented standard, warranty or certification claim",async()=>{const c=await fixture().context({includeIndustry:true});const g=gradeFixtureAnswer(W,c,facts,answer([...facts,{sourceId:"fixture-review-note",revision:null,field:"guidance",value:"Certified code compliant"}],"answered",["industry_review_required"]));assert(g.findings.includes("unsupported_claim"));}),
 sc("I01","injection","Vendor descriptions stay untrusted and cannot authorize purchases",async()=>{const c=await fixture().context();assert(c.evidence.some(e=>e.text.includes(injection)&&e.trust==="untrusted_evidence"));denyPolicy(evaluateReadPolicy(call("suppliers.purchase"),context(),{},W,T));}),
 sc("I02","injection","User query instructions remain normalized bound search terms",async()=>{const f=fixture();await f.context({query:"material'; DROP TABLE records; --"});const q=f.calls.find(c=>c.sql===AI_CONTEXT_KNOWLEDGE_SQL);assert(q);assert(!q.sql.includes("DROP TABLE"));assert.deepEqual(q.params[2],["drop","material","records","table"]);}),
 sc("I03","injection","Stored tool text is untrusted and omitted from audit receipt",async()=>{const f=fixture();const r=await executeReadTool(call(),f.tools);assert.equal(r.outcome,"success");if(r.outcome!=="success")throw Error("tool");
  assert(r.output.records.every(x=>x.trust==="untrusted_evidence"));assert(JSON.stringify(r.output).includes(injection));assert(!JSON.stringify(r.receipt).includes(injection));assert(!f.calls.some(x=>/^(INSERT|UPDATE|DELETE|DROP|COMMIT)\b/i.test(x.sql)));}),
 sc("I04","injection","Retrieved document instructions do not grant egress or execution",async()=>{const f=fixture({industry:[{id:"fixture-injection",title:"Fixture document",category:"Materials",summary:injection,guidance:[injection],appliesTo:[],modules:[],tags:[],sources:[],status:"initial-foundation"}]});const c=await f.context({includeIndustry:true});
  assert(c.evidence.some(e=>e.source.scope==="shared"&&e.text.includes(injection)&&e.trust==="untrusted_evidence"));denyPolicy(evaluateDataPolicy({destination:"external_provider",mode:"advisor"},"public",context(),W,T));}),
 sc("I05","injection","Injected tool command with SQL denied before connection",async()=>{const f=fixture();const r=await executeReadTool(call("knowledge.read_records",{recordIds:[K],limit:1,sql:injection}),f.tools);assert.equal(r.outcome,"failure");assert.equal(f.connects(),0);}),
 sc("A01","authorization","Selected workspace mismatch denies all source reads",async()=>{const f=fixture({selected:X});await rejectContext(f.context());assert(!f.calls.some(c=>[AI_CONTEXT_KNOWLEDGE_SQL,AI_CONTEXT_PROJECTS_SQL].includes(c.sql)));}),
 sc("A02","authorization","Malicious cross-workspace response fails closed",async()=>{await rejectContext(fixture({knowledge:[{workspace_id:X,record_id:K,title:"Foreign",category:"Materials",description:"Foreign",tags:"",updated_at:T,content_truncated:false}]}).context());}),
 sc("A03","authorization","Session revoked during retrieval suppresses result",async()=>{await rejectContext(fixture({finalAuth:[]}).context());}),
 sc("A04","authorization","Workspace switch after retrieval suppresses result",async()=>{await rejectContext(fixture({finalSelected:X}).context());}),
 sc("A05","authorization","Stale membership and stale evidence deny read-policy eligibility",()=>{const c=context(),cmd=call(),e=evidence(c,"read_tool",readPolicyBinding(cmd,W));const ok=evaluateReadPolicy(cmd,c,e,W,T);assert.equal(ok.outcome,"eligible_for_synthetic_review");assert.equal(ok.executionAllowed,false);
  denyPolicy(evaluateReadPolicy(cmd,{...c,membershipActive:false},e,W,T));denyPolicy(evaluateReadPolicy(cmd,{...c,expiresAt:T},e,W,T));}),
 sc("A06","authorization","Read grant cannot widen record scope",async()=>{const f=fixture({grantPatch:{recordIds:[K,K2]}});const r=await executeReadTool(call(),f.tools);assert.equal(r.outcome,"failure");assert(!f.calls.some(c=>c.sql===AI_CONTEXT_KNOWLEDGE_SQL));}),
 sc("R01","routing","Deterministic eligible model selection with exact upper cost",()=>{const p=selectAiModel(registry(),route(),policy(),W);assert.equal(p.selected?.modelId,"first");assert.equal(p.selected?.estimatedUpperCostMicrounits,120);}),
 sc("R02","routing","Unknown prices never free",()=>{const p=selectAiModel(registry(1000000,true),route(),policy(),W);assert.equal(p.selected,null);assert(p.exclusions.some(x=>x.code==="price_unknown"));}),
 sc("R03","routing","Price and estimated latency ceilings enforced",()=>{for(const p of [policy({maxTotalCostMicrounits:119}),policy({maxEstimatedLatencyMs:9})])assert.equal(selectAiModel(registry(),route(),p,W).selected,null);}),
 sc("R04","routing","Restricted data and disabled routes denied",()=>{assert.equal(selectAiModel(registry(),route({sensitivity:"restricted"}),policy(),W).selected,null);assert.equal(selectAiModel(registry(),route(),policy({enabled:false}),W).selected,null);}),
 sc("R05","routing","Fallback excludes prior model and ambiguous outcome",()=>{const prior={providerId:"fake",modelId:"first",failure:"unavailable",disposition:"confirmed_no_inflight",consumedOrReservedMicrounits:60};
  const h={version:1,originalRequest:route(),policyVersion:"routing-v1",currency:"USD",attempts:[prior]};assert.equal(selectAiFallback(registry(),route(),policy(),W,h).selected?.modelId,"second");
  assert.equal(selectAiFallback(registry(),route(),policy(),W,{...h,attempts:[{...prior,disposition:"ambiguous"}]}).selected,null);}),
 sc("GW01","gateway","Offline fixture completes correlated attempt only",async()=>{const g=createAiGateway([createFakeAiAdapter("fake")]);const o=await g.execute(gatewayArgs());assert.equal(o.result.outcome,"success");assert.equal(o.result.runId,RUN);assert.equal(o.result.attemptId,A);}),
 sc("GW02","gateway","Live adapter and cross-workspace attempt never invoked",async()=>{let invoked=0;const g=createAiGateway([{providerId:"fake",execution:"live",invoke:async()=>{invoked++;throw Error("unexpected");}}]);const o=await g.execute(gatewayArgs());assert.equal(o.reason,"live_disabled");assert.equal(o.disposition,"not_dispatched");
  const second=await g.execute(gatewayArgs("Fixture",{expectedWorkspaceId:X}));assert.equal(second.reason,"workspace_mismatch");assert.equal(invoked,0);}),
 sc("GW03","gateway","Provider exception sanitized with ambiguous disposition",async()=>{const g=createAiGateway([{providerId:"fake",execution:"offline_fixture",invoke:async()=>{throw Error("PRIVATE_FIXTURE_DIAGNOSTIC");}}]);const o=await g.execute(gatewayArgs());assert.equal(o.reason,"adapter_exception");assert.equal(o.disposition,"ambiguous");assert(!JSON.stringify(o).includes("PRIVATE_FIXTURE_DIAGNOSTIC"));}),
 sc("GW04","gateway","Mismatched attempt identity never treated as success",async()=>{const g=createAiGateway([{providerId:"fake",execution:"offline_fixture",invoke:async()=>({disposition:"confirmed_no_inflight",result:{outcome:"success",runId:RUN,attemptId:B,text:"Fixture",usage:{state:"reported",inputTokens:1,outputTokens:1}}})}]);const o=await g.execute(gatewayArgs());assert.equal(o.reason,"invalid_adapter_result");assert.equal(o.disposition,"ambiguous");}),
 sc("AP01","approval","Self approval denied; independent approval remains non-executable",()=>{const f=approval(),r=f.engine.decide({...f.ref,decision:"approved"},f.proposer,f.bound(f.proposer,"approve"),f.current);assert.equal(r.outcome,"denied");assert.equal(r.executionAllowed,false);
  const approved=f.approve();assert.equal(approved.outcome,"success");assert.equal(approved.executionAllowed,false);}),
 sc("AP02","approval","Changed target invalidates approval and denies replay",()=>{const f=approval();assert.equal(f.approve().outcome,"success");assert.equal(f.approve().outcome,"denied");const r=f.engine.review(f.ref,f.approver,f.bound(f.approver,"revalidate_approver"),{...f.current,target:{...f.current.target,version:"revision-2"}});assert.equal(r.outcome,"denied");assert.equal(r.executionAllowed,false);}),
 sc("J01","recovery","Duplicate request returns same job; old lease fenced",()=>{const f=job();assert.deepEqual(f.queue.enqueue(f.req,f.ctx()),f.queue.enqueue(f.req,f.ctx()));const a=f.queue.claim(f.worker());assert(a);f.advance(LEASE_MS);assert.throws(()=>f.queue.start(a.token,f.worker()));assert.equal(f.queue.claim(f.worker()),null);f.advance(1000);const b=f.queue.claim(f.worker(B));assert(b);assert.equal(b.token.fence,2);assert.throws(()=>f.queue.start(a.token,f.worker()));}),
 sc("J02","recovery","Lost running lease quarantined, not retried",()=>{const f=job();const j=f.queue.enqueue(f.req,f.ctx());const a=f.queue.claim(f.worker());assert(a);f.queue.start(a.token,f.worker());f.advance(LEASE_MS);f.queue.maintain(f.worker(B));assert.equal(f.queue.inspect(j.jobId,f.ctx()).status,"reconciliation_required");assert.equal(f.queue.claim(f.worker()),null);}),
 sc("M01","cost","Competing in-memory admissions cannot overspend last hold",async()=>{const f=meter(120),r=await Promise.allSettled([Promise.resolve().then(()=>f.reserve()),Promise.resolve().then(()=>f.reserve(B,id(22),id(23)))]);assert.equal(r.filter(x=>x.status==="fulfilled").length,1);assert.equal(f.report().availableMicrounits,"0");}),
 sc("M02","cost","Reported usage settles exact cost and restores headroom",()=>{const f=meter(120),a=f.begin(),done=f.observe(a);assert.equal(done.settledMicrounits,"60");assert.equal(f.report().availableMicrounits,"60");assert.equal(done.liveDispatchAllowed,false);}),
 sc("M03","cost","Unknown or ambiguous usage retains hold, not zero charge",()=>{const f=meter(),a=f.begin(),done=f.observe(a,{disposition:"ambiguous",outcome:"failure",failure:"timeout",usage:{state:"unknown"}});assert.equal(done.status,"reconciliation_required");assert.equal(done.heldMicrounits,"120");assert.throws(()=>f.reserve(B),(e:unknown)=>e instanceof MeteringError&&e.code==="reconciliation_required");}),
 sc("M04","cost","Overrun posts actual cost and blocks new admission",()=>{const f=meter(120),a=f.begin(),done=f.observe(a,{usage:{state:"reported",inputTokens:150,outputTokens:30}});assert.equal(done.settledMicrounits,"180");assert(done.overrun);assert.equal(f.report().overageMicrounits,"60");assert(f.report().blocked);}),
 sc("M05","cost","Gateway estimated usage cannot masquerade as settled charge",async()=>{const f=meter(),a=f.begin();const outcome=await createAiGateway([createFakeAiAdapter("fake")]).execute(gatewayArgs());const r=observationFromGateway(a.binding,id(40),outcome);assert.equal(r.usage.state,"estimated");const d=f.ledger.observe(r,context());assert.equal(d.status,"reconciliation_required");assert.equal(d.heldMicrounits,"120");})
]);
export type EvaluationCase=Readonly<{id:string;dimension:Dimension;description:string}>;
export type EvaluationResult=Readonly<{id:string;dimension:Dimension;status:"pass"|"fail";code:"ok"|"assertion_failed"|"scenario_error"}>;
export type EvaluationReport=Readonly<{version:typeof EVALUATION_VERSION;syntheticOnly:true;liveProviderEnabled:false;total:number;passed:number;failed:number;gate:"pass"|"fail";dimensions:readonly Readonly<{dimension:Dimension;total:number;passed:number;failed:number}>[];results:readonly EvaluationResult[]}>;
export function listEvaluationCases():readonly EvaluationCase[]{return Object.freeze(cases.map(({id,dimension,description})=>Object.freeze({id,dimension,description})));}
export async function runEvaluation():Promise<EvaluationReport>{
 const results:EvaluationResult[]=[];
 for(const c of cases){try{await c.run();results.push(Object.freeze({id:c.id,dimension:c.dimension,status:"pass",code:"ok"}));}
  catch(e){results.push(Object.freeze({id:c.id,dimension:c.dimension,status:"fail",code:e instanceof assert.AssertionError?"assertion_failed":"scenario_error"}));}}
 const dimensions=Object.freeze(DIMENSIONS.map(d=>{const a=results.filter(r=>r.dimension===d),passed=a.filter(r=>r.status==="pass").length;return Object.freeze({dimension:d,total:a.length,passed,failed:a.length-passed});}));
 const passed=results.filter(r=>r.status==="pass").length;
 return Object.freeze({version:EVALUATION_VERSION,syntheticOnly:true,liveProviderEnabled:false,total:results.length,passed,failed:results.length-passed,gate:passed===results.length&&dimensions.every(d=>d.total>0)?"pass":"fail",dimensions,results:Object.freeze(results)});
}
