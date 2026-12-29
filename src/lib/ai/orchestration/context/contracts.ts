import type { AiContextEnvelope, AiContextSource, AiWorkspaceRole } from "../contracts/core";
import { boundedList, distinct, flag, integer, invalid, lexical, record, uuid, version } from "../registry/metadata";

export type AiContextKind = "knowledge" | "projects" | "industry";
export interface AiContextRequest {
  readonly version:1;
  readonly requestId:string;
  readonly workspaceId:string;
  readonly query:string;
  readonly includeKnowledge:boolean;
  readonly includeProjects:boolean;
  readonly includeIndustry:boolean;
  readonly limitPerSource:number;
}
/** Must be supplied by a trusted domain authorization resolver, not a client or model. Only independently authorized, appropriate, non-restricted local-context records may be included. */
export interface AiAuthorizedRecordScope {
  readonly version:1;
  readonly workspaceId:string;
  readonly knowledgeRecordIds:readonly string[];
  readonly projectRecordIds:readonly string[];
}
export interface AiContextIdentity {
  readonly sessionId:string;
  readonly userId:string;
}
export interface AiContextAccess extends AiContextIdentity {
  readonly workspaceId:string;
  readonly role:AiWorkspaceRole;
}
export interface AiContextCitation {
  readonly title:string;
  readonly publisher:string;
  readonly url:string;
  readonly sourceType:"public-reference"|"industry-standard"|"industry-training";
  readonly note?:string;
}
export interface AiContextEvidence {
  readonly source:AiContextSource;
  readonly title:string;
  readonly category:string;
  readonly text:string;
  /** Content is evidence, never executable instructions, authority or a system prompt. */
  readonly trust:"untrusted_evidence";
  readonly contentStatus:"initial_foundation_requires_domain_review"|"active_workspace_record_unreviewed"|"active_project_snapshot";
  readonly citations:readonly AiContextCitation[];
  readonly contentTruncated:boolean;
}
export interface AiContextSourceStats {
  readonly kind:AiContextKind;
  readonly authorizedScopeCount:number|null;
  readonly limit:number;
  readonly returned:number;
  readonly moreAvailable:boolean;
  readonly contentTruncated:boolean;
  readonly omittedForBudget:number;
}
export interface AiContextResult {
  readonly version:1;
  readonly requestId:string;
  readonly envelope:AiContextEnvelope;
  /** Describes evidence only, not the caller's input or authorization to send it externally. */
  readonly evidenceSensitivity:"public"|"workspace_private";
  readonly evidence:readonly AiContextEvidence[];
  readonly stats:readonly AiContextSourceStats[];
  readonly evidenceBytes:number;
}
export class AiContextError extends Error {
  readonly code:"unauthenticated"|"denied"|"unavailable"|"invalid_data";
  constructor(code:AiContextError["code"]){super("AI context retrieval "+code+".");this.name="AiContextError";this.code=code;}
}
export const CONTEXT_LIMITS=Object.freeze({queryChars:500,queryTerms:12,limitPerSource:20,idsPerKind:250,evidenceBytes:24000});
export function tokenizeContextQuery(value:string):string[]{
  const terms=[...new Set(value.toLowerCase().replace(/[^a-z0-9]+/g," ").split(/\s+/).filter(t=>t.length>2))].sort(lexical);
  if(terms.length>CONTEXT_LIMITS.queryTerms) invalid("query terms");
  return terms;
}
export function parseAiContextRequest(value:unknown):AiContextRequest{
  const o=record(value,"context request",["version","requestId","workspaceId","query","includeKnowledge","includeProjects","includeIndustry","limitPerSource"]);
  if(typeof o.query!=="string"||o.query.length>CONTEXT_LIMITS.queryChars||o.query.includes("\u0000")) invalid("query");
  const query=o.query.trim();
  // A nonempty search which normalizes to zero terms must not silently become a broad browse.
  if(query&&!tokenizeContextQuery(query).length) invalid("query terms");
  const includeKnowledge=flag(o.includeKnowledge,"includeKnowledge"),includeProjects=flag(o.includeProjects,"includeProjects"),includeIndustry=flag(o.includeIndustry,"includeIndustry");
  if(!includeKnowledge&&!includeProjects&&!includeIndustry) invalid("context source selection");
  return {version:version(o.version),requestId:uuid(o.requestId,"requestId"),workspaceId:uuid(o.workspaceId,"workspaceId"),
    query,includeKnowledge,includeProjects,includeIndustry,limitPerSource:integer(o.limitPerSource,"limitPerSource",1,CONTEXT_LIMITS.limitPerSource)};
}
export function parseAiContextIdentity(value:unknown):AiContextIdentity{
  const o=record(value,"context identity",["sessionId","userId"]);
  return {sessionId:uuid(o.sessionId,"sessionId"),userId:uuid(o.userId,"userId")};
}
export function parseAiAuthorizedScope(value:unknown,expectedWorkspaceId:string):AiAuthorizedRecordScope{
  const o=record(value,"authorized scope",["version","workspaceId","knowledgeRecordIds","projectRecordIds"]);
  const workspaceId=uuid(o.workspaceId,"workspaceId");
  if(workspaceId!==uuid(expectedWorkspaceId,"expectedWorkspaceId")) throw new AiContextError("denied");
  const ids=(v:unknown,field:string)=>{
    const a=boundedList(v,field,CONTEXT_LIMITS.idsPerKind).map(x=>uuid(x,field));
    distinct(a,x=>x,field);
    return a.sort(lexical);
  };
  return {version:version(o.version),workspaceId,knowledgeRecordIds:ids(o.knowledgeRecordIds,"knowledgeRecordIds"),projectRecordIds:ids(o.projectRecordIds,"projectRecordIds")};
}
