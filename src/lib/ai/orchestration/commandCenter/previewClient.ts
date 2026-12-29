/** Browser-safe request/response boundary. No server-only imports, credentials or authority. */
import {parseAiContextEnvelope} from "../contracts/validation";
import type {AiContextSource} from "../contracts/core";
import {tokenizeContextQuery} from "../context/contracts";
import type {AiContextCitation,AiContextEvidence,AiContextResult,AiContextSourceStats} from "../context/contracts";
import {boundedList,choice,distinct,flag,integer,record,uuid,version} from "../registry/metadata";
import {parseRecordOptionsPage,parseRecordOptionsRequest} from "./recordOptionsContract";
import type {RecordOptionsRequest,RecordOptionsPage} from "./recordOptionsContract";

export const MAX_SELECTED=20;
export type ContextInput=Readonly<{version:1;workspaceId:string;query:string;includeKnowledge:boolean;includeProjects:boolean;includeIndustry:boolean;limitPerSource:number;knowledgeRecordIds:readonly string[];projectRecordIds:readonly string[]}>;
export function buildContextInput(workspaceId:string,query:string,knowledge:readonly string[],projects:readonly string[],industry:boolean,limit:number,privateAllowed:boolean):ContextInput{
 const ids=(a:readonly string[])=>{
  const result=boundedList(a,"selection",MAX_SELECTED).map(x=>uuid(x,"selected ID"));distinct(result,x=>x,"selection");return result.sort();
 };
 const k=ids(knowledge),p=ids(projects),q=query.trim();
 if((k.length||p.length)&&!privateAllowed||(!k.length&&!p.length&&!industry)||query.length>500||query.includes("\u0000")||q&&!tokenizeContextQuery(q).length)throw Error("Invalid context selection.");
 return {version:1,workspaceId:uuid(workspaceId,"workspace"),query:q,includeKnowledge:k.length>0,includeProjects:p.length>0,includeIndustry:flag(industry,"industry"),
  limitPerSource:integer(limit,"limit",1,20),knowledgeRecordIds:k,projectRecordIds:p};
}
const text=(value:unknown,max:number)=>{
 if(typeof value!=="string"||value.length>max||value.includes("\u0000"))throw Error("Invalid text.");return value;
};
export function safeCitationUrl(raw:unknown):string{
 const link=text(raw,2048),url=new URL(link);
 if(url.protocol!=="https:"||url.username||url.password)throw Error("Invalid citation URL.");
 return link;
}
const identity=(s:AiContextSource)=>JSON.stringify(s);
export function parseContextPreview(raw:unknown,input:ContextInput):AiContextResult{
 const r=record(raw,"context preview",["version","mode","liveProviderEnabled","executionAllowed","persistenceEnabled","context"]);
 if(r.version!==1||r.mode!=="isolated_read_only_preview"||r.liveProviderEnabled!==false||r.executionAllowed!==false||r.persistenceEnabled!==false)throw Error("Invalid context mode.");
 const c=record(r.context,"context",["version","requestId","envelope","evidenceSensitivity","evidence","stats","evidenceBytes"]);
 const envelope=parseAiContextEnvelope(c.envelope,input.workspaceId);
 const allowed=(s:AiContextSource)=>s.scope==="shared"?input.includeIndustry:
  s.sensitivity==="workspace_private"&&typeof s.revision==="string"&&(s.kind==="knowledge_record"?input.knowledgeRecordIds.includes(s.sourceId):s.kind==="operational_record"&&input.projectRecordIds.includes(s.sourceId));
 if(envelope.sources.some(s=>!allowed(s)||s.retrievedAt!==envelope.retrievedAt))throw Error("Unexpected evidence scope.");
 const rawEvidence=boundedList(c.evidence,"evidence",60);
 const evidence:AiContextEvidence[]=rawEvidence.map((item,i)=>{
  const v=record(item,"evidence",["source","title","category","text","trust","contentStatus","citations","contentTruncated"]);
  const source=parseAiContextEnvelope({...envelope,sources:[v.source]},input.workspaceId).sources[0];
  if(!envelope.sources[i]||identity(source)!==identity(envelope.sources[i])||!allowed(source)||v.trust!=="untrusted_evidence")throw Error("Evidence identity mismatch.");
  const status=source.scope==="shared"?"initial_foundation_requires_domain_review":source.kind==="knowledge_record"?"active_workspace_record_unreviewed":"active_project_snapshot";
  if(v.contentStatus!==status)throw Error("Unexpected evidence status.");
  const citations:AiContextCitation[]=boundedList(v.citations,"citations",10).map(item=>{
   if(!item||typeof item!=="object")throw Error("Invalid citation.");
   const hasNote=Object.hasOwn(item,"note"),a=record(item,"citation",hasNote?["title","publisher","url","sourceType","note"]:["title","publisher","url","sourceType"]);
   return {title:text(a.title,512),publisher:text(a.publisher,512),url:safeCitationUrl(a.url),sourceType:choice(a.sourceType,["public-reference","industry-standard","industry-training"],"sourceType"),...(hasNote?{note:text(a.note,800)}:{})};
  });
  if(source.scope==="workspace"&&citations.length)throw Error("Unexpected private citations.");
  return {source,title:text(v.title,512),category:text(v.category,512),text:text(v.text,10000),trust:"untrusted_evidence",contentStatus:status,citations,contentTruncated:flag(v.contentTruncated,"contentTruncated")};
 });
 if(envelope.sources.length!==evidence.length)throw Error("Missing evidence.");
 const expectedKinds=[...(input.includeKnowledge?["knowledge"]:[]),...(input.includeProjects?["projects"]:[]),...(input.includeIndustry?["industry"]:[])];
 const kindFor=(e:AiContextEvidence)=>e.source.scope==="shared"?"industry":e.source.kind==="knowledge_record"?"knowledge":"projects";
 const stats:AiContextSourceStats[]=boundedList(c.stats,"stats",3).map((item,i)=>{
  const s=record(item,"source stats",["kind","authorizedScopeCount","limit","returned","moreAvailable","contentTruncated","omittedForBudget"]);
  const kind=choice(s.kind,["knowledge","projects","industry"],"kind");
  if(kind!==expectedKinds[i]||s.limit!==input.limitPerSource)throw Error("Statistics mismatch.");
  const expectedScope=kind==="knowledge"?input.knowledgeRecordIds.length:kind==="projects"?input.projectRecordIds.length:null;
  if(s.authorizedScopeCount!==expectedScope)throw Error("Scope count mismatch.");
  const returned=integer(s.returned,"returned",0,input.limitPerSource),actual=evidence.filter(e=>kindFor(e)===kind);
  const moreAvailable=flag(s.moreAvailable,"moreAvailable"),contentTruncated=flag(s.contentTruncated,"contentTruncated"),omittedForBudget=integer(s.omittedForBudget,"omitted",0,input.limitPerSource);
  if(returned!==actual.length||returned+omittedForBudget>input.limitPerSource||actual.some(e=>e.contentTruncated)&&!contentTruncated)throw Error("Inconsistent source stats.");
  return {kind,authorizedScopeCount:expectedScope,limit:input.limitPerSource,returned,moreAvailable,contentTruncated,omittedForBudget};
 });
 if(stats.length!==expectedKinds.length||envelope.completeness!==(stats.some(s=>s.moreAvailable||s.contentTruncated||s.omittedForBudget>0)?"partial":"complete_for_scope"))throw Error("Completeness mismatch.");
 const sensitivity=evidence.some(e=>e.source.scope==="workspace")?"workspace_private":"public";
 if(c.evidenceSensitivity!==sensitivity)throw Error("Evidence sensitivity mismatch.");
 const evidenceBytes=integer(c.evidenceBytes,"evidence bytes",0,24000);
 if(evidenceBytes!==rawEvidence.reduce<number>((sum,item)=>sum+new TextEncoder().encode(JSON.stringify(item)).length,0))throw Error("Evidence size mismatch.");
 return {version:version(c.version),requestId:uuid(c.requestId,"requestId"),envelope,evidenceSensitivity:sensitivity,evidence,stats,evidenceBytes};
}

export class PreviewHttpError extends Error{
 constructor(readonly status:number){super(status===401?"Sign in again to retrieve context.":status===403?"Access denied. Recheck your selected workspace and records.":status===404?"The isolated preview is not available.":status===400||status===413||status===415?"Check your selection and search text.":"Unable to retrieve context. Try again.");}
}
export async function postPreview(path:"/api/ai/orchestration/context"|"/api/ai/orchestration/record-options",input:unknown,signal:AbortSignal,send:typeof fetch=fetch):Promise<unknown>{
 const response=await send(path,{method:"POST",credentials:"same-origin",cache:"no-store",redirect:"error",signal,
  headers:{"Content-Type":"application/json","Accept":"application/json"},body:JSON.stringify(input)});
 if(!response.ok)throw new PreviewHttpError(response.status);
 if(!/^application\/json(?:;|$)/i.test(response.headers.get("content-type")??""))throw Error("Invalid response.");
 const reader=response.body?.getReader();if(!reader)throw Error("Invalid response.");
 const parts:Uint8Array[]=[];let size=0;
 try{
  for(;;){const v=await reader.read();if(v.done)break;size+=v.value.length;
   if(size>131072){void reader.cancel().catch(()=>{});throw Error("Response exceeds preview limit.");}parts.push(v.value);}
  const all=new Uint8Array(size);let pos=0;for(const part of parts){all.set(part,pos);pos+=part.length;}
  return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(all));
 }finally{reader.releaseLock();}
}
export async function loadRecordOptions(raw:RecordOptionsRequest,signal:AbortSignal,send:typeof fetch=fetch):Promise<RecordOptionsPage>{
 const req=parseRecordOptionsRequest(raw);return parseRecordOptionsPage(await postPreview("/api/ai/orchestration/record-options",req,signal,send),req);
}
export async function loadContext(input:ContextInput,signal:AbortSignal,send:typeof fetch=fetch):Promise<AiContextResult>{
 return parseContextPreview(await postPreview("/api/ai/orchestration/context",input,signal,send),input);
}
/** Cancellation alone is not sufficient: a transport can ignore aborts. Check ticket identity as well. */
export class LatestPreviewRequest{
 private current:AbortController|null=null;
 start(){this.cancel();const controller=new AbortController();this.current=controller;return {signal:controller.signal,isCurrent:()=>this.current===controller&&!controller.signal.aborted};}
 cancel(){this.current?.abort();this.current=null;}
}
