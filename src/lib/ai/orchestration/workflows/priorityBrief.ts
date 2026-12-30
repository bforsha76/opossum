// AIO.16B: bounded, provider-independent preparation only. No provider transport,
// database writes, session tokens or arbitrary prompt text are accepted here.
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const day=/^\d{4}-\d{2}-\d{2}$/;
const statusPattern=/^[a-z][a-z0-9_-]{0,31}$/;
const roles=["owner","admin"] as const;
export const PRIORITY_BRIEF_VERSION="workspace-priority-brief-v1" as const;
export const MAX_PROJECTS=100;
export const MAX_TASKS=1000;
export const QUALIFIED_LOCAL_MODEL="qwen2.5-coder:7b" as const;
export type Recommendation="review_blocked"|"review_overdue"|"review_urgent"|"review_high"|"review_upcoming"|"review_missing_due"|"monitor";
export type BriefCounts=Readonly<{
  projects:number; tasks:number; outstanding:number; blocked:number;
  overdue:number; urgent:number; high:number; upcoming:number; missingDue:number;
}>;
export type PriorityBrief=Readonly<{
  version:typeof PRIORITY_BRIEF_VERSION; asOf:string; counts:BriefCounts;
  recommendations:readonly Recommendation[]; scope:"returned_records_only";
  providerDispatched:false; recordsChanged:false;
}>;
export const recommendationLabels:Readonly<Record<Recommendation,string>>=Object.freeze({
  review_blocked:"Review blocked tasks with their responsible owners.",
  review_overdue:"Review overdue tasks and confirm recovery dates.",
  review_urgent:"Review urgent outstanding tasks.",
  review_high:"Review high-priority outstanding tasks.",
  review_upcoming:"Review deadlines within the next seven calendar days.",
  review_missing_due:"Review outstanding tasks without a recorded due date.",
  monitor:"Monitor the returned work records for changes."
});
function fail():never{throw Error("Priority brief cannot be prepared from this workspace response.");}
function object(v:unknown):Record<string,unknown>{
  if(!v||typeof v!=="object"||Array.isArray(v))return fail();
  return v as Record<string,unknown>;
}
function id(v:unknown):string{
  if(typeof v!=="string"||!uuid.test(v))return fail();
  return v.toLowerCase();
}
function classification(v:unknown):string{
  if(typeof v!=="string"||!statusPattern.test(v))return fail();
  return v;
}
function dateOnly(v:unknown):string{
  if(typeof v!=="string"||!day.test(v))return fail();
  const d=new Date(v+"T00:00:00.000Z");
  if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==v)return fail();
  return v;
}
function due(v:unknown):string|null{
  if(v===null)return null;
  if(typeof v!=="string")return fail();
  if(day.test(v))return dateOnly(v);
  // PG date values may be serialized as UTC ISO timestamps.
  if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(v)||!Number.isFinite(Date.parse(v)))return fail();
  return dateOnly(v.slice(0,10));
}
function recommendations(c:BriefCounts):Recommendation[]{
  const out:Recommendation[]=[];
  if(c.blocked)out.push("review_blocked");
  if(c.overdue)out.push("review_overdue");
  if(c.urgent)out.push("review_urgent");
  if(c.high)out.push("review_high");
  if(c.upcoming)out.push("review_upcoming");
  if(c.missingDue)out.push("review_missing_due");
  return out.length?out:["monitor"];
}
/** The only accepted business evidence is a bounded projection from the existing
 * authorized business-context endpoint. Titles, names, IDs and notes are never
 * included in the brief or future model input. Counts are not workspace totals. */
export function preparePriorityBrief(raw:unknown,asOf:string):PriorityBrief{
  const current=dateOnly(asOf),r=object(raw);
  if(!Array.isArray(r.projects)||r.projects.length>MAX_PROJECTS||!Array.isArray(r.tasks)||r.tasks.length>MAX_TASKS)return fail();
  const projects=new Set<string>(),tasks=new Set<string>();
  for(const rawProject of r.projects){
    const p=object(rawProject),key=id(p.id);if(projects.has(key))return fail();projects.add(key);
  }
  let outstanding=0,blocked=0,overdue=0,urgent=0,high=0,upcoming=0,missingDue=0;
  const end=new Date(Date.parse(current+"T00:00:00.000Z")+7*86400000).toISOString().slice(0,10);
  for(const rawTask of r.tasks){
    const t=object(rawTask),key=id(t.id);if(tasks.has(key))return fail();tasks.add(key);
    const status=classification(t.status),priority=classification(t.priority),deadline=due(t.due_date);
    // Match the established Command Center definition of outstanding.
    if(status==="completed"||status==="cancelled")continue;
    outstanding++;
    if(status==="blocked")blocked++;
    if(priority==="urgent")urgent++;
    if(priority==="high")high++;
    if(deadline===null)missingDue++;
    else if(deadline<current)overdue++;
    else if(deadline<end)upcoming++;
  }
  const counts=Object.freeze({projects:projects.size,tasks:tasks.size,outstanding,blocked,overdue,urgent,high,upcoming,missingDue});
  return Object.freeze({version:PRIORITY_BRIEF_VERSION,asOf:current,counts,recommendations:Object.freeze(recommendations(counts)),
    scope:"returned_records_only",providerDispatched:false,recordsChanged:false});
}
/** Fixed local-only model contract for downstream isolated execution qualification.
 * It carries aggregate counts only, never arbitrary user text or record identifiers.
 * This preparation is not authorization or an execution permit. */
export function localModelInput(brief:PriorityBrief){
  // Validate again, construct a fresh exact projection rather than forwarding objects.
  const c=object(brief.counts),keys=["projects","tasks","outstanding","blocked","overdue","urgent","high","upcoming","missingDue"] as const;
  if(Object.keys(c).length!==keys.length||keys.some(k=>typeof c[k]!=="number"||!Number.isSafeInteger(c[k])||Number(c[k])<0))return fail();
  const counts=Object.freeze(Object.fromEntries(keys.map(k=>[k,c[k]])) as unknown as BriefCounts);
  if(brief.version!==PRIORITY_BRIEF_VERSION||brief.scope!=="returned_records_only"||brief.providerDispatched!==false||brief.recordsChanged!==false||
    counts.projects>MAX_PROJECTS||counts.tasks>MAX_TASKS||counts.outstanding>counts.tasks||
    counts.blocked>counts.outstanding||counts.urgent+counts.high>counts.outstanding||
    counts.overdue+counts.upcoming+counts.missingDue>counts.outstanding)return fail();
  const allowed=recommendations(counts);
  return Object.freeze({version:PRIORITY_BRIEF_VERSION,provider:"ollama" as const,model:QUALIFIED_LOCAL_MODEL,
    transmission:"local_only" as const,executionAllowed:false as const,asOf:dateOnly(brief.asOf),counts,
    allowedRecommendations:Object.freeze(allowed)});
}
/** Fixed prompt for an isolated local inference adapter. This function performs
 * no transport, persistence or dispatch; only server-reconstructed evidence
 * may later be admitted to a durable authorization lane. */
export function localPriorityPrompt(brief:PriorityBrief):string {
  const input=localModelInput(brief);
  return "Rank the supplied recommendation codes for review based only on the aggregate counts. Return a JSON object with exactly one key, recommendations, containing every allowed code once. Do not output prose, record data or actions. Evidence: "+JSON.stringify({asOf:input.asOf,counts:input.counts,allowedRecommendations:input.allowedRecommendations});
}
/** A future model may only rank the supplied recommendation codes, not introduce
 * actions, record references, prose, or provider choices. No inference here. */
export function parsePriorityModelOutput(raw:unknown,brief:PriorityBrief):readonly Recommendation[]|null{
  try{
    const allowed=localModelInput(brief).allowedRecommendations,r=object(raw);
    if(Object.keys(r).length!==1||!Array.isArray(r.recommendations)||r.recommendations.length!==allowed.length||
      new Set(r.recommendations).size!==allowed.length||!r.recommendations.every(x=>allowed.includes(x as Recommendation)))return null;
    return Object.freeze([...r.recommendations] as Recommendation[]);
  }catch{return null;}
}
type BoundWorkspace=Readonly<{userId:string;workspaceId:string;role:typeof roles[number]}>;
function boundWorkspace(raw:unknown,expected:string):BoundWorkspace{
  const r=object(raw),c=object(r.current),role=c.role;
  if(r.selectionBound!==true||id(c.id)!==expected||!roles.includes(role as typeof roles[number]))return fail();
  if(!Array.isArray(r.workspaces)||!r.workspaces.some(w=>{const x=object(w);return id(x.id)===expected&&x.role===role;}))return fail();
  return Object.freeze({userId:id(r.userId),workspaceId:expected,role:role as typeof roles[number]});
}
async function getJson(send:typeof fetch,url:string,signal?:AbortSignal):Promise<unknown>{
  signal?.throwIfAborted();
  const r=await send(url,{credentials:"same-origin",cache:"no-store",redirect:"error",signal});
  if(!r.ok)return fail();
  const value:unknown=await r.json();signal?.throwIfAborted();return value;
}
/** Browser-only preparation, independent GET confirmation before and after the
 * existing server-authorized data retrieval. This is not server authorization
 * for future execution; isolated execution must reconstruct evidence server-side. */
export async function readPriorityBrief(workspaceId:string,asOf:string,signal?:AbortSignal,send:typeof fetch=fetch):Promise<PriorityBrief>{
  const expected=id(workspaceId);dateOnly(asOf);
  const before=boundWorkspace(await getJson(send,"/api/workspaces",signal),expected);
  const raw=await getJson(send,"/api/ai/business-context?workspaceId="+encodeURIComponent(expected),signal);
  const brief=preparePriorityBrief(raw,asOf);
  const after=boundWorkspace(await getJson(send,"/api/workspaces",signal),expected);
  if(after.userId!==before.userId||after.role!==before.role)return fail();
  signal?.throwIfAborted();return brief;
}
