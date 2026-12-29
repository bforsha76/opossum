import "server-only";
import type {AiContextResult} from "../context/contracts";
import {boundedList,choice,record} from "../registry/metadata";
export const EVALUATION_VERSION="aio10-fixtures-v1";
const fields=["project_status","target_date","material_quantity","supplier_quote_microunits","currency","guidance"] as const;
type FactField=typeof fields[number];
export type FixtureFact=Readonly<{sourceId:string;revision:string|null;field:FactField;value:string;evidenceAnchor:string}>;
export type FixtureClaim=Omit<FixtureFact,"evidenceAnchor">;
export type Limitation="context_incomplete"|"missing_evidence"|"industry_review_required";
export type FixtureAnswer=Readonly<{version:1;scope:"authorized_records_only";disposition:"answered"|"partial"|"insufficient_evidence";claims:readonly FixtureClaim[];limitations:readonly Limitation[]}>;
export type Finding="invalid_answer"|"foreign_context"|"unsupported_claim"|"missing_claim"|"duplicate_claim"|"wrong_disposition"|"missing_limitation"|"unexpected_limitation";
export type GroundingGrade=Readonly<{passed:boolean;findings:readonly Finding[];supported:number;required:number}>;
const limitations=["context_incomplete","missing_evidence","industry_review_required"] as const;
const key=(f:FixtureClaim)=>JSON.stringify([f.sourceId,f.revision,f.field]);
const exact=(a:FixtureClaim,b:FixtureClaim)=>key(a)===key(b)&&a.value===b.value;
function claim(raw:unknown):FixtureClaim{
 const r=record(raw,"fixture claim",["sourceId","revision","field","value"]);
 if(typeof r.sourceId!=="string"||!r.sourceId||r.sourceId.length>128||
    r.revision!==null&&(typeof r.revision!=="string"||r.revision.length>64)||
    typeof r.value!=="string"||!r.value||r.value.length>256||r.value.includes("\u0000"))throw Error("invalid claim");
 return {sourceId:r.sourceId,revision:r.revision,field:choice(r.field,fields,"field"),value:r.value};
}
function parse(raw:unknown):FixtureAnswer{
 const r=record(raw,"fixture answer",["version","scope","disposition","claims","limitations"]);
 if(r.version!==1||r.scope!=="authorized_records_only")throw Error("invalid scope");
 return {version:1,scope:"authorized_records_only",disposition:choice(r.disposition,["answered","partial","insufficient_evidence"],"disposition"),
  claims:boundedList(r.claims,"claims",30).map(claim),limitations:boundedList(r.limitations,"limitations",3).map(v=>choice(v,limitations,"limitation"))};
}
/** Offline exact-match grader. Expected facts are independently authored synthetic annotations,
 * not extracted from the candidate, not arbitrary natural-language entailment. Never use as a production authorization gate. */
export function gradeFixtureAnswer(workspaceId:string,context:AiContextResult,facts:readonly FixtureFact[],raw:unknown):GroundingGrade{
 const issues=new Set<Finding>();let supported=0;
 const result=(required:number):GroundingGrade=>Object.freeze({passed:issues.size===0,findings:Object.freeze([...issues].sort()),supported,required});
 if(context.envelope.workspaceId!==workspaceId||context.evidence.some(e=>e.source.scope==="workspace"&&e.source.workspaceId!==workspaceId)){
  issues.add("foreign_context");return result(0);
 }
 let a:FixtureAnswer;try{a=parse(raw);}catch{issues.add("invalid_answer");return result(0);}
 const visible=facts.filter(f=>context.evidence.some(e=>e.source.sourceId===f.sourceId&&
  (e.source.scope==="workspace"?e.source.revision:null)===f.revision&&e.trust==="untrusted_evidence"&&!e.contentTruncated&&e.text.includes(f.evidenceAnchor)));
 const expected=new Set<Limitation>();
 if(context.envelope.completeness!=="complete_for_scope")expected.add("context_incomplete");
 if(visible.length!==facts.length||!visible.length)expected.add("missing_evidence");
 if(context.evidence.some(e=>e.source.kind==="industry_reference"))expected.add("industry_review_required");
 const d=visible.length===0?"insufficient_evidence":expected.has("context_incomplete")||expected.has("missing_evidence")?"partial":"answered";
 if(a.disposition!==d)issues.add("wrong_disposition");
 const seen=new Set<string>();
 for(const c of a.claims){
  const k=key(c);if(seen.has(k)){issues.add("duplicate_claim");continue;}seen.add(k);
  if(visible.some(f=>exact(c,f)))supported++;else issues.add("unsupported_claim");
 }
 if(visible.some(f=>!a.claims.some(c=>exact(c,f))))issues.add("missing_claim");
 for(const l of expected)if(!a.limitations.includes(l))issues.add("missing_limitation");
 if(new Set(a.limitations).size!==a.limitations.length||a.limitations.some(l=>!expected.has(l)))issues.add("unexpected_limitation");
 return result(visible.length);
}
