import assert from "node:assert/strict";
import { test } from "node:test";
import { AIO7_POLICY_VERSION, evaluateReadPolicy, evaluateDataPolicy, readPolicyBinding } from "../../../src/lib/ai/orchestration/policy/engine";
import type { EvidencePurpose, PolicyDecision } from "../../../src/lib/ai/orchestration/policy/engine";
import { SyntheticApprovalEngine, draftPolicyBinding, proposalPolicyBinding, proposalFingerprintMatches, PROPOSAL_TTL_MS, APPROVAL_TTL_MS, SYNTHETIC_APPROVAL_TOOL } from "../../../src/lib/ai/orchestration/approvals/engine";
import type { ApprovalResult, ApprovalReason, SyntheticProposal } from "../../../src/lib/ai/orchestration/approvals/engine";
import { lookupReadTool } from "../../../src/lib/ai/orchestration/tools/catalog";

const id=(n:number)=>`${n.toString(16).padStart(8,"0")}-1234-4234-8234-123456789abc`;
const W=id(1),X=id(2),U=id(3),A=id(4),S=id(5),AS=id(6),R=id(7),P=id(8),K=id(9);
const start="2026-12-28T12:00:00.000Z";
const add=(t:string,n:number)=>new Date(Date.parse(t)+n).toISOString();
function context(now=start,who=U,session=S,role="owner",ceiling=2){
 return {version:1,principal:{kind:"user",workspaceId:W,userId:who,role},sessionId:session,selectedWorkspaceId:W,
  policyVersion:AIO7_POLICY_VERSION,authorityCeiling:ceiling,workspaceActive:true,membershipActive:true,sessionActive:true,
  syntheticOnly:true,checkedAt:now,expiresAt:add(now,60000)};
}
function evidence(c:ReturnType<typeof context>,purpose:EvidencePurpose,binding:string,now=c.checkedAt){
 return {version:1,workspaceId:c.principal.workspaceId,userId:c.principal.userId,sessionId:c.sessionId,role:c.principal.role,
  policyVersion:AIO7_POLICY_VERSION,purpose,binding,classification:"workspace_private",decision:"allowed",checkedAt:now,expiresAt:add(now,60000)};
}
const call={version:1,callId:R,toolId:"projects.read_headers",toolVersion:"1.0.0",schemaVersion:"1",input:{recordIds:[P],limit:1}};
const raw={recordId:P,expectedVersion:"revision-1",label:"Synthetic label"};
const readEvidence=(c=context(),v:unknown=call)=>evidence(c,"read_tool",readPolicyBinding(v,W));
function policyPass(d:PolicyDecision){assert.equal(d.outcome,"eligible_for_synthetic_review");assert.equal(d.executionAllowed,false);}
function policyFail(d:PolicyDecision,reason?:string){assert.equal(d.outcome,"denied");assert.equal(d.executionAllowed,false);if(d.outcome==="denied"&&reason)assert.equal(d.reason,reason);}
function success<T>(r:ApprovalResult<T>):T{assert.equal(r.outcome,"success");assert.equal(r.executionAllowed,false);if(r.outcome!=="success")throw Error("expected success");return r.value;}
function denied<T>(r:ApprovalResult<T>,reason:ApprovalReason){assert.equal(r.outcome,"denied");assert.equal(r.executionAllowed,false);if(r.outcome==="denied")assert.equal(r.reason,reason);assert.equal("value" in r,false);}
function fixture(){
 let now=start;
 const engine=new SyntheticApprovalEngine(W,()=>now);
 const proposer=()=>context(now), approver=()=>context(now,A,AS,"admin");
 const create=(value=raw)=>success(engine.createDraft(value,R,proposer(),evidence(proposer(),"draft",draftPolicyBinding(value,W,R))));
 const ref=(s:SyntheticProposal)=>({proposalId:s.proposal.proposalId,fingerprint:s.proposal.fingerprint});
 const bound=(s:SyntheticProposal,c:ReturnType<typeof context>,purpose:"approve"|"deny"|"revoke"|"revalidate_proposer"|"revalidate_approver")=>evidence(c,purpose,proposalPolicyBinding(s.proposal.proposalId,s.proposal.fingerprint,W,purpose),now);
 const current=(s:SyntheticProposal)=>({proposerContext:proposer(),proposerEvidence:bound(s,proposer(),"revalidate_proposer"),target:{workspaceId:W,recordId:P,version:"revision-1",active:true}});
 const decide=(s:SyntheticProposal,decision="approved")=>engine.decide({...ref(s),decision},approver(),bound(s,approver(),decision==="approved"?"approve":"deny"),current(s));
 const review=(s:SyntheticProposal)=>engine.review(ref(s),approver(),bound(s,approver(),"revalidate_approver"),current(s));
 return {engine,proposer,approver,create,ref,bound,current,decide,review,advance:(n:number)=>{now=add(now,n);},now:()=>now};
}
test("read policy permits exact current synthetic review only, never execution",()=>{
 policyPass(evaluateReadPolicy(call,context(),readEvidence(),W,start));
 assert.equal(lookupReadTool(SYNTHETIC_APPROVAL_TOOL.toolId),undefined);
});
test("unknown tool, write action, raw authority and version drift denied",()=>{
 for(const v of [{...call,toolId:"projects.delete"},{...call,toolVersion:"2"},{...call,workspaceId:W},{...call,input:{...call.input,sql:"SELECT *"}}])
  policyFail(evaluateReadPolicy(v,context(),readEvidence(),W,start),"tool_disabled");
});
test("record scope, call identity and limit are fingerprint-bound",()=>{
 for(const v of [{...call,callId:K},{...call,input:{recordIds:[K],limit:1}},{...call,input:{recordIds:[P],limit:2}}])
  policyFail(evaluateReadPolicy(v,context(),readEvidence(),W,start),"domain_denied");
});
test("search normalization is stable and terms are bound",()=>{
 const a={...call,toolId:"knowledge.search_records",input:{recordIds:[P,K],limit:2,query:"wood SHOP wood"}};
 const b={...a,input:{recordIds:[K,P],limit:2,query:"shop wood"}};
 assert.equal(readPolicyBinding(a,W),readPolicyBinding(b,W));
 policyFail(evaluateReadPolicy({...b,input:{...b.input,query:"other"}},context(),readEvidence(context(),a),W,start),"domain_denied");
});
test("workspace selection, inactive membership/session/workspace, service identities denied",()=>{
 for(const c of [{...context(),selectedWorkspaceId:X},{...context(),workspaceActive:false},{...context(),membershipActive:false},{...context(),sessionActive:false},{...context(),principal:{kind:"service",workspaceId:W,serviceId:"worker",delegationId:U}}])
  policyFail(evaluateReadPolicy(call,c,readEvidence(),W,start));
});
test("roles and authority ceilings do not delegate access",()=>{
 for(const role of ["manager","member","viewer"])policyFail(evaluateReadPolicy(call,context(start,U,S,role),readEvidence(),W,start),"inactive_authority");
 for(const n of [3,4])policyFail(evaluateReadPolicy(call,context(start,U,S,"owner",n),readEvidence(),W,start),"authority_ceiling");
 policyFail(evaluateReadPolicy(call,context(),true,W,start),"domain_denied");
});
test("inactive, wrong-policy, future, stale or overlong authority snapshots denied",()=>{
 for(const c of [{...context(),policyVersion:"old"},{...context(),syntheticOnly:false},{...context(),checkedAt:add(start,1)},{...context(),expiresAt:start},{...context(),expiresAt:add(start,60001)}])
  policyFail(evaluateReadPolicy(call,c,readEvidence(),W,start));
});
test("exact domain evidence actor, session, policy, purpose, classification and decision checked",()=>{
 const c=context(),e=readEvidence();
 for(const patch of [{workspaceId:X},{userId:A},{sessionId:AS},{role:"admin"},{policyVersion:"other"},{purpose:"approve"},{binding:"0".repeat(64)},{classification:"restricted"},{decision:"denied"},{expiresAt:start},{checkedAt:add(start,1)},{expiresAt:add(start,60001)},{extra:true}])
  policyFail(evaluateReadPolicy(call,c,{...e,...patch},W,start));
});
test("classification supplied independently; external dispatch always denied",()=>{
 for(const classification of ["restricted","secret","unknown"])policyFail(evaluateDataPolicy({destination:"synthetic_local",mode:"advisor"},classification,context(),W,start));
 for(const classification of ["public","workspace_private"])for(const destination of ["external_provider","external_recipient"])
  policyFail(evaluateDataPolicy({destination,mode:"advisor"},classification,context(),W,start),"egress_disabled");
 policyFail(evaluateDataPolicy({destination:"synthetic_local",mode:"advisor",classification:"public"},"restricted",context(),W,start),"invalid_input");
 policyPass(evaluateDataPolicy({destination:"synthetic_local",mode:"advisor"},"public",context(),W,start));
});
test("authority ceiling constrains observer, advisor and draft modes",()=>{
 policyPass(evaluateDataPolicy({destination:"synthetic_local",mode:"observer"},"public",context(start,U,S,"owner",0),W,start));
 policyFail(evaluateDataPolicy({destination:"synthetic_local",mode:"advisor"},"public",context(start,U,S,"owner",0),W,start),"authority_ceiling");
 policyFail(evaluateDataPolicy({destination:"synthetic_local",mode:"draft"},"public",context(start,U,S,"owner",1),W,start),"authority_ceiling");
});
test("draft is server-owned immutable snapshot and fingerprint",()=>{
 const f=fixture(),d={...raw,label:"  Cafe\u0301  "},s=f.create(d);
 d.label="changed";assert.deepEqual(s.proposal.arguments,{label:"Café"});assert.equal(s.proposal.runId,R);assert.equal(s.proposal.workspaceId,W);
 assert.ok(Object.isFrozen(s)&&Object.isFrozen(s.proposal)&&Object.isFrozen(s.proposal.arguments)&&Object.isFrozen(s.proposal.targets)&&Object.isFrozen(s.proposal.targets[0]));
 assert.equal(s.proposal.expiresAt,add(start,PROPOSAL_TTL_MS));assert.ok(proposalFingerprintMatches(s));assert.equal(s.risk,"hypothetical_local_write");
});
test("canonical proposal fingerprint rejects altered argument, targets, IDs, expiry, role and policy",()=>{
 const s=fixture().create(),p=s.proposal;
 for(const patch of [{arguments:{label:"other"}},{targets:[{recordId:K,expectedVersion:"revision-1"}]},{targets:[{recordId:P,expectedVersion:"revision-2"}]},{proposalId:K},{runId:K},{workspaceId:X},{proposer:{...p.proposer,role:"admin"}},{expiresAt:add(p.expiresAt,1)},{policyVersion:"other"},{toolVersion:"2"},{impactSummary:"other"},{fingerprint:"0".repeat(64)}])
  assert.equal(proposalFingerprintMatches({...s,proposal:{...p,...patch}}),false);
 assert.equal(proposalFingerprintMatches({...s,createdAt:add(start,1)}),false);
});
test("canonical draft rejects excess fields, malformed labels and authority injection",()=>{
 const f=fixture(),c=f.proposer(),e=evidence(c,"draft",draftPolicyBinding(raw,W,R));
 for(const v of [{...raw,toolId:"purchase.execute"},{...raw,role:"owner"},{...raw,label:""},{...raw,label:"x".repeat(241)},{...raw,label:"x\u0000"},{...raw,label:"\ud800"},{...raw,recordId:"bad"}])denied(f.engine.createDraft(v,R,c,e),"invalid_input");
});
test("draft requires exact normalized argument, target, run and actor grant",()=>{
 const f=fixture(),c=f.proposer(),e=evidence(c,"draft",draftPolicyBinding(raw,W,R));
 denied(f.engine.createDraft({...raw,label:"changed"},R,c,e),"domain_denied");
 denied(f.engine.createDraft(raw,K,c,e),"domain_denied");
 denied(f.engine.createDraft(raw,R,{...c,authorityCeiling:1},e),"authority_ceiling");
});
test("approval and synthetic review require separate current actor and current target",()=>{
 const f=fixture(),s=f.create(),r=success(f.decide(s));
 assert.equal(r.status,"approved");assert.equal(r.decision?.actorUserId,A);assert.equal(r.decision?.expiresAt,add(start,APPROVAL_TTL_MS));
 assert.equal(r.executionAllowed,false);assert.equal(success(f.review(s)).approvalId,r.approvalId);
 assert.equal("arguments" in r,false);assert.ok(!JSON.stringify(r).includes(raw.label));
});
test("pending cannot review; forged fingerprints, IDs and decision object rejected",()=>{
 const f=fixture(),s=f.create();
 denied(f.review(s),"not_approved");
 denied(f.engine.review({...f.ref(s),fingerprint:"0".repeat(64)},f.approver(),f.bound(s,f.approver(),"revalidate_approver"),f.current(s)),"fingerprint_mismatch");
 denied(f.engine.review({...f.ref(s),proposalId:K},f.approver(),f.bound(s,f.approver(),"revalidate_approver"),f.current(s)),"not_found");
 denied(f.engine.decide({...f.ref(s),decision:"approved",actorUserId:A},f.approver(),f.bound(s,f.approver(),"approve"),f.current(s)),"invalid_input");
});
test("self-approval denied, including different session of same user",()=>{
 const f=fixture(),s=f.create(),c=context(start,U,AS,"owner");
 denied(f.engine.decide({...f.ref(s),decision:"approved"},c,f.bound(s,c,"approve"),f.current(s)),"self_approval");
});
test("mismatched approval purpose and actor scope rejected",()=>{
 const f=fixture(),s=f.create(),c=f.approver();
 denied(f.engine.decide({...f.ref(s),decision:"approved"},c,f.bound(s,c,"deny"),f.current(s)),"domain_denied");
 denied(f.engine.decide({...f.ref(s),decision:"approved"},c,{...f.bound(s,c,"approve"),workspaceId:X},f.current(s)),"domain_denied");
});
test("approval is one decision only; denial is terminal",()=>{
 const f=fixture(),s=f.create();const deniedView=success(f.decide(s,"denied"));assert.equal(deniedView.status,"denied");
 denied(f.decide(s),"not_pending");denied(f.review(s),"not_approved");
 const t=f.create();success(f.decide(t));denied(f.decide(t),"not_pending");
});
test("approval cannot be transplanted onto another proposal with identical arguments",()=>{
 const f=fixture(),s=f.create(),t=f.create();assert.notEqual(s.proposal.fingerprint,t.proposal.fingerprint);
 success(f.decide(s));denied(f.review(t),"not_approved");
 denied(f.engine.decide({...f.ref(t),decision:"approved"},f.approver(),f.bound(s,f.approver(),"approve"),f.current(t)),"domain_denied");
});
test("approval expires at exact boundary, proposal caps approval lifetime",()=>{
 const f=fixture(),s=f.create();success(f.decide(s));f.advance(APPROVAL_TTL_MS);denied(f.review(s),"expired");
 const g=fixture(),t=g.create();g.advance(PROPOSAL_TTL_MS-1000);assert.equal(success(g.decide(t)).decision?.expiresAt,t.proposal.expiresAt);g.advance(1000);denied(g.review(t),"expired");
});
test("pending expired proposal cannot be approved",()=>{
 const f=fixture(),s=f.create();f.advance(PROPOSAL_TTL_MS);denied(f.decide(s),"expired");
});
test("revocation by original approver is terminal and repeated approval blocked",()=>{
 const f=fixture(),s=f.create();success(f.decide(s));
 const a=f.approver(),v=success(f.engine.revoke(f.ref(s),a,f.bound(s,a,"revoke")));assert.equal(v.status,"revoked");assert.equal(v.revokedAt,start);
 denied(f.review(s),"not_approved");denied(f.decide(s),"not_pending");denied(f.engine.revoke(f.ref(s),a,f.bound(s,a,"revoke")),"not_approved");
});
test("other approver or different session cannot revoke or revalidate",()=>{
 const f=fixture(),s=f.create();success(f.decide(s));
 for(const c of [context(start,K,AS,"admin"),context(start,A,S,"admin"),context(start,A,AS,"owner")]){
  denied(f.engine.revoke(f.ref(s),c,f.bound(s,c,"revoke")),"actor_changed");
  denied(f.engine.review(f.ref(s),c,f.bound(s,c,"revalidate_approver"),f.current(s)),"actor_changed");
 }
});
test("changed target version invalidates pending or approved proposal; no resurrection",()=>{
 const f=fixture(),s=f.create();success(f.decide(s));const c=f.current(s);
 denied(f.engine.review(f.ref(s),f.approver(),f.bound(s,f.approver(),"revalidate_approver"),{...c,target:{...c.target,version:"revision-2"}}),"stale_target");
 denied(f.review(s),"not_approved");
 const t=f.create();const v=f.current(t);denied(f.engine.decide({...f.ref(t),decision:"approved"},f.approver(),f.bound(t,f.approver(),"approve"),{...v,target:{...v.target,active:false}}),"stale_target");denied(f.decide(t),"not_pending");
});
test("cross-workspace target and mismatched proposer authority denied",()=>{
 const f=fixture(),s=f.create();success(f.decide(s));const c=f.current(s),a=f.approver();
 denied(f.engine.review(f.ref(s),a,f.bound(s,a,"revalidate_approver"),{...c,target:{...c.target,workspaceId:X}}),"stale_target");
 const p=context(start,U,AS,"owner");denied(f.engine.review(f.ref(s),a,f.bound(s,a,"revalidate_approver"),{...c,proposerContext:p,proposerEvidence:f.bound(s,p,"revalidate_proposer")}),"actor_changed");
});
test("current proposer and approver are both required, not historical snapshots",()=>{
 const f=fixture(),s=f.create();success(f.decide(s));const a=f.approver(),c=f.current(s);
 denied(f.engine.review(f.ref(s),{...a,sessionActive:false},f.bound(s,a,"revalidate_approver"),c),"inactive_authority");
 denied(f.engine.review(f.ref(s),a,f.bound(s,a,"revalidate_approver"),{...c,proposerContext:{...c.proposerContext,membershipActive:false}}),"inactive_authority");
 denied(f.engine.review(f.ref(s),a,f.bound(s,a,"revalidate_approver"),{...c,proposerEvidence:{...c.proposerEvidence,decision:"denied"}}),"domain_denied");
});
test("clock rollback denied, approval does not become executable or resurrect",()=>{
 const f=fixture(),s=f.create();success(f.decide(s));f.advance(100);success(f.review(s));f.advance(-1);denied(f.review(s),"clock_invalid");
});
test("in-memory ledger is bounded and isolated per engine",()=>{
 const f=fixture(),s=f.create();success(f.decide(s));const g=fixture();denied(g.review(s),"not_found");
 for(let i=1;i<100;i++)f.create();const c=f.proposer();denied(f.engine.createDraft(raw,R,c,evidence(c,"draft",draftPolicyBinding(raw,W,R))),"capacity");
});
