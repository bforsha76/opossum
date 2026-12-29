import type { AiContextSource } from "../contracts/core";
import { parseAiContextEnvelope } from "../contracts/validation";
import { boundedList, choice, distinct, flag, metadataKey, record, uuid } from "../registry/metadata";
import { AiContextError, CONTEXT_LIMITS, parseAiAuthorizedScope, parseAiContextIdentity, parseAiContextRequest, tokenizeContextQuery } from "./contracts";
import type { AiAuthorizedRecordScope, AiContextAccess, AiContextCitation, AiContextEvidence, AiContextKind, AiContextRequest, AiContextResult, AiContextSourceStats } from "./contracts";
import { AI_CONTEXT_KNOWLEDGE_SQL, AI_CONTEXT_PROJECTS_SQL, readContextAccess, withContextReadOnly } from "./postgres";
import type { AiContextClient, AiContextPool } from "./postgres";

export type AiDomainScopeResolver=(access:AiContextAccess,request:AiContextRequest,client:AiContextClient)=>Promise<unknown>;
export interface AiContextDependencies{
  readonly pool:AiContextPool;
  /** Trusted server-derived session identity from existing authentication, never supplied to a route by its caller. */
  readonly identity:unknown;
  readonly selectedWorkspace:(client:AiContextClient)=>Promise<string|null>;
  /** Must enforce existing per-record/domain authorization. No default full-workspace scope. */
  readonly resolveAuthorizedScope:AiDomainScopeResolver;
  /** Local curated reference provider, not a network fetch. */
  readonly searchIndustry:(query:string,limit:number)=>readonly unknown[]|Promise<readonly unknown[]>;
}
type Group={kind:AiContextKind;scopeCount:number|null;items:AiContextEvidence[]};

function clipped(value:unknown,max:number,required=false):{text:string;truncated:boolean}{
  if(typeof value!=="string"||value.length>100000||value.includes("\u0000")||(required&&!value.trim()))
    throw new AiContextError("invalid_data");
  const chars=Array.from(value);
  return {text:chars.slice(0,max).join(""),truncated:chars.length>max};
}
function revision(value:unknown):string{
  const s=value instanceof Date&&Number.isFinite(value.getTime())?value.toISOString():value;
  if(typeof s!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(s)||
    !Number.isFinite(Date.parse(s))||new Date(s).toISOString()!==s) throw new AiContextError("invalid_data");
  return s;
}
function privateSource(o:Record<string,unknown>,workspaceId:string,ids:ReadonlySet<string>,kind:"knowledge_record"|"operational_record",retrievedAt:string):AiContextSource{
  const sourceId=uuid(o.record_id,"record_id");
  if(uuid(o.workspace_id,"workspace_id")!==workspaceId||!ids.has(sourceId)) throw new AiContextError("denied");
  return {scope:"workspace",workspaceId,kind,sourceId,sensitivity:"workspace_private",retrievedAt,revision:revision(o.updated_at)};
}
function knowledgeRow(value:unknown,workspaceId:string,ids:ReadonlySet<string>,retrievedAt:string):AiContextEvidence{
  const o=record(value,"knowledge row",["workspace_id","record_id","title","category","description","tags","updated_at","content_truncated"]);
  const source=privateSource(o,workspaceId,ids,"knowledge_record",retrievedAt);
  const title=clipped(o.title,256,true),category=clipped(o.category,256),description=clipped(o.description,2000),tags=clipped(o.tags,512);
  const contentTruncated=flag(o.content_truncated,"content_truncated")||[title,category,description,tags].some(x=>x.truncated);
  return {source,title:title.text,category:category.text,text:description.text+(tags.text?"\nTags: "+tags.text:""),
    trust:"untrusted_evidence",contentStatus:"active_workspace_record_unreviewed",citations:[],contentTruncated};
}
function projectRow(value:unknown,workspaceId:string,ids:ReadonlySet<string>,retrievedAt:string):AiContextEvidence{
  const o=record(value,"project row",["workspace_id","record_id","title","reference_number","status","priority","target_completion_date","updated_at","content_truncated"]);
  const source=privateSource(o,workspaceId,ids,"operational_record",retrievedAt);
  const title=clipped(o.title,256,true),reference=clipped(o.reference_number,128),status=clipped(o.status,128),priority=clipped(o.priority,128),target=clipped(o.target_completion_date,64);
  const contentTruncated=flag(o.content_truncated,"content_truncated")||[title,reference,status,priority,target].some(x=>x.truncated);
  return {source,title:title.text,category:"Project header",text:"Reference: "+reference.text+"\nStatus: "+status.text+"\nPriority: "+priority.text+"\nTarget completion: "+target.text,
    trust:"untrusted_evidence",contentStatus:"active_project_snapshot",citations:[],contentTruncated};
}
function industryRow(value:unknown,retrievedAt:string):AiContextEvidence{
  const o=record(value,"industry entry",["id","title","category","summary","guidance","appliesTo","modules","tags","sources","status"]);
  if(o.status!=="initial-foundation") throw new AiContextError("invalid_data");
  const title=clipped(o.title,256,true),category=clipped(o.category,256),summary=clipped(o.summary,1200);
  let truncated=title.truncated||category.truncated||summary.truncated;
  const joined=(v:unknown,field:string,max:number)=>{
    const a=boundedList(v,field,30).map(x=>clipped(x,500));
    truncated ||= a.some(x=>x.truncated);
    const result=clipped(a.map(x=>x.text).join("\n"),max);
    truncated ||= result.truncated;
    return result.text;
  };
  const guidance=joined(o.guidance,"guidance",2200),applies=joined(o.appliesTo,"appliesTo",600);
  const citations=boundedList(o.sources,"citations",10).map((v):AiContextCitation=>{
    if(!v||typeof v!=="object") throw new AiContextError("invalid_data");
    const hasNote=Object.hasOwn(v,"note");
    const c=record(v,"citation",hasNote?["title","publisher","url","sourceType","note"]:["title","publisher","url","sourceType"]);
    const t=clipped(c.title,256,true),p=clipped(c.publisher,256,true);
    truncated ||= t.truncated||p.truncated;
    if(typeof c.url!=="string"||c.url.length>2048) throw new AiContextError("invalid_data");
    const url=new URL(c.url);
    if(url.protocol!=="https:"||url.username||url.password) throw new AiContextError("invalid_data");
    const note=hasNote?clipped(c.note,400):null;
    truncated ||= note?.truncated??false;
    return {title:t.text,publisher:p.text,url:c.url,sourceType:choice(c.sourceType,["public-reference","industry-standard","industry-training"],"sourceType"),...(note?{note:note.text}:{})};
  });
  const source:AiContextSource={scope:"shared",kind:"industry_reference",sourceId:metadataKey(o.id,"industry id"),sensitivity:"public",retrievedAt};
  return {source,title:title.text,category:category.text,text:summary.text+"\nGuidance:\n"+guidance+(applies?"\nApplies to:\n"+applies:""),
    trust:"untrusted_evidence",contentStatus:"initial_foundation_requires_domain_review",citations,contentTruncated:truncated};
}
function groupRows(value:unknown,kind:AiContextKind,scopeCount:number|null,limit:number,convert:(row:unknown)=>AiContextEvidence):Group{
  try{
    const items=boundedList(value,"retrieved rows",limit+1).map(convert);
    distinct(items,x=>x.source.sourceId,"source identity");
    return {kind,scopeCount,items};
  }catch(e){if(e instanceof AiContextError) throw e;throw new AiContextError("invalid_data");}
}
function assemble(request:AiContextRequest,retrievedAt:string,groups:Group[]):AiContextResult{
  const evidence:AiContextEvidence[]=[],stats:AiContextSourceStats[]=[];
  let evidenceBytes=0;
  for(const group of groups){
    const visible=group.items.slice(0,request.limitPerSource);
    let returned=0,omittedForBudget=0;
    for(const item of visible){
      const size=new TextEncoder().encode(JSON.stringify(item)).length;
      if(evidenceBytes+size>CONTEXT_LIMITS.evidenceBytes){omittedForBudget++;continue;}
      evidence.push(item);returned++;evidenceBytes+=size;
    }
    stats.push({kind:group.kind,authorizedScopeCount:group.scopeCount,limit:request.limitPerSource,returned,
      moreAvailable:group.items.length>request.limitPerSource,contentTruncated:visible.some(x=>x.contentTruncated),omittedForBudget});
  }
  const partial=stats.some(s=>s.moreAvailable||s.contentTruncated||s.omittedForBudget>0);
  const envelope=parseAiContextEnvelope({version:1,workspaceId:request.workspaceId,retrievedAt,
    completeness:partial?"partial":"complete_for_scope",
    selection:"Only requested sources and explicitly authorized active record IDs; knowledge keyword matches, scoped project headers, and curated industry references. Not a workspace-wide inventory.",
    sources:evidence.map(x=>x.source)},request.workspaceId);
  return {version:1,requestId:request.requestId,envelope,evidenceSensitivity:evidence.some(i=>i.source.scope==="workspace")?"workspace_private":"public",evidence,stats,evidenceBytes};
}
async function selected(deps:AiContextDependencies,client:AiContextClient,expected:string):Promise<void>{
  const value=await deps.selectedWorkspace(client);
  try{if(!value||uuid(value,"selected workspace")!==expected) throw new AiContextError("denied");}
  catch{throw new AiContextError("denied");}
}
async function scopeFor(deps:AiContextDependencies,access:AiContextAccess,request:AiContextRequest,client:AiContextClient):Promise<AiAuthorizedRecordScope>{
  try{return parseAiAuthorizedScope(await deps.resolveAuthorizedScope(access,request,client),request.workspaceId);}
  catch{throw new AiContextError("denied");}
}
function assertPrivateRole(access:AiContextAccess):void{
  // Conservative initial policy until each existing module's finer permission rules are verified.
  if(access.role!=="owner"&&access.role!=="admin") throw new AiContextError("denied");
}

/** Staged server-owned read service. No routes, persistence, provider calls or autonomous tools. */
export async function retrieveAiContext(rawRequest:unknown,deps:AiContextDependencies):Promise<AiContextResult>{
  const request=parseAiContextRequest(rawRequest),identity=parseAiContextIdentity(deps.identity);
  const privateRequested=request.includeKnowledge||request.includeProjects;
  const terms=tokenizeContextQuery(request.query),fetchLimit=request.limitPerSource+1;
  return withContextReadOnly(deps.pool,async client=>{
    await selected(deps,client,request.workspaceId);
    const access=await readContextAccess(client,identity,request.workspaceId);
    if(privateRequested) assertPrivateRole(access);
    const scope=privateRequested?await scopeFor(deps,access,request,client):null;
    const retrievedAt=new Date().toISOString(),groups:Group[]=[];
    if(request.includeKnowledge&&scope){
      const ids=scope.knowledgeRecordIds;
      const rows=ids.length?(await client.query(AI_CONTEXT_KNOWLEDGE_SQL,[request.workspaceId,[...ids],terms,fetchLimit])).rows:[];
      groups.push(groupRows(rows,"knowledge",ids.length,request.limitPerSource,row=>knowledgeRow(row,request.workspaceId,new Set(ids),retrievedAt)));
    }
    if(request.includeProjects&&scope){
      const ids=scope.projectRecordIds;
      const rows=ids.length?(await client.query(AI_CONTEXT_PROJECTS_SQL,[request.workspaceId,[...ids],fetchLimit])).rows:[];
      groups.push(groupRows(rows,"projects",ids.length,request.limitPerSource,row=>projectRow(row,request.workspaceId,new Set(ids),retrievedAt)));
    }
    if(request.includeIndustry){
      // Existing reference search uses only normalized terms, not executable content.
      const rows=await deps.searchIndustry(terms.join(" "),fetchLimit);
      groups.push(groupRows(rows,"industry",null,request.limitPerSource,row=>industryRow(row,retrievedAt)));
    }
    const result=assemble(request,retrievedAt,groups);
    // Re-evaluate scope and selected workspace/membership before releasing the result. No guarantee
    // of atomicity with future provider dispatch; that caller must re-authorize again.
    if(privateRequested){
      const renewed=await scopeFor(deps,access,request,client);
      if(JSON.stringify(renewed)!==JSON.stringify(scope)) throw new AiContextError("denied");
    }
    await selected(deps,client,request.workspaceId);
    const rechecked=await readContextAccess(client,identity,request.workspaceId);
    if(rechecked.role!==access.role) throw new AiContextError("denied");
    if(privateRequested) assertPrivateRole(rechecked);
    return result;
  });
}
