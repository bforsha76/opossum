import type { Pool, PoolClient } from "pg";
import { choice, record, uuid } from "../registry/metadata";
import { AiContextError } from "./contracts";
import type { AiContextAccess, AiContextIdentity } from "./contracts";

export type AiContextClient=Pick<PoolClient,"query"|"release">;
export type AiContextPool=Pick<Pool,"connect">;

/** READ ONLY incompatible with existing write authorization's FOR SHARE locks, so use read checks. */
export const AI_CONTEXT_AUTH_SQL=`
SELECT w.id::text AS workspace_id, u.id::text AS user_id, s.id::text AS session_id, wm.role::text AS role
FROM public.user_sessions s
JOIN public.users u ON u.id=s.user_id
JOIN public.workspace_members wm ON wm.user_id=u.id
JOIN public.workspaces w ON w.id=wm.workspace_id
WHERE s.id=$1::uuid AND u.id=$2::uuid AND w.id=$3::uuid
  AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
  AND u.status='active' AND wm.status='active' AND w.status='active'
LIMIT 2`;

/** No interpolation, wildcard LIKE or caller-selected fields. Search within explicit authorized IDs only. */
export const AI_CONTEXT_KNOWLEDGE_SQL=`
WITH scoped AS (
  SELECT k.workspace_id::text AS workspace_id, k.record_id::text AS record_id,
    left(k.title,256) AS title, left(k.category,256) AS category,
    left(k.description,2000) AS description,
    left(coalesce(array_to_string(k.tags,' '),''),512) AS tags,
    k.updated_at AS updated_at,
    (char_length(k.title)>256 OR char_length(k.category)>256 OR char_length(k.description)>2000
      OR char_length(coalesce(array_to_string(k.tags,' '),''))>512) AS content_truncated,
    coalesce((SELECT sum(
      CASE WHEN strpos(lower(k.title),term.value)>0 THEN 5 ELSE 0 END +
      CASE WHEN strpos(lower(k.category),term.value)>0 THEN 3 ELSE 0 END +
      CASE WHEN strpos(lower(coalesce(array_to_string(k.tags,' '),'')),term.value)>0 THEN 4 ELSE 0 END +
      CASE WHEN strpos(lower(k.description),term.value)>0 THEN 1 ELSE 0 END
    ) FROM unnest($3::text[]) AS term(value)),0) AS score
  FROM public.knowledge_records k
  JOIN public.opossum_records r ON r.workspace_id=k.workspace_id AND r.id=k.record_id
  WHERE k.workspace_id=$1::uuid AND k.record_id=ANY($2::uuid[]) AND r.lifecycle_status='active'
)
SELECT workspace_id,record_id,title,category,description,tags,updated_at,content_truncated
FROM scoped WHERE cardinality($3::text[])=0 OR score>0
ORDER BY score DESC,updated_at DESC,record_id ASC
LIMIT $4::integer`;

/** Only project headers explicitly authorized by the domain resolver. No tasks, people or financial details. */
export const AI_CONTEXT_PROJECTS_SQL=`
SELECT p.workspace_id::text AS workspace_id,p.record_id::text AS record_id,
  left(coalesce(p.name::text,''),256) AS title,
  left(coalesce(p.reference_number::text,''),128) AS reference_number,
  left(coalesce(p.status::text,''),128) AS status,
  left(coalesce(p.priority::text,''),128) AS priority,
  left(coalesce(p.target_completion_date::text,''),64) AS target_completion_date,
  r.updated_at AS updated_at,
  (char_length(coalesce(p.name::text,''))>256 OR char_length(coalesce(p.reference_number::text,''))>128
   OR char_length(coalesce(p.status::text,''))>128 OR char_length(coalesce(p.priority::text,''))>128
   OR char_length(coalesce(p.target_completion_date::text,''))>64) AS content_truncated
FROM public.projects p
JOIN public.opossum_records r ON r.workspace_id=p.workspace_id AND r.id=p.record_id
WHERE p.workspace_id=$1::uuid AND p.record_id=ANY($2::uuid[]) AND r.lifecycle_status='active'
ORDER BY r.updated_at DESC,p.record_id ASC
LIMIT $3::integer`;

export async function readContextAccess(client:AiContextClient,identity:AiContextIdentity,workspaceId:string):Promise<AiContextAccess>{
  const result=await client.query(AI_CONTEXT_AUTH_SQL,[identity.sessionId,identity.userId,workspaceId]);
  if(result.rows.length!==1) throw new AiContextError("denied");
  const o=record(result.rows[0],"access row",["workspace_id","user_id","session_id","role"]);
  if(uuid(o.workspace_id,"workspaceId")!==workspaceId||uuid(o.user_id,"userId")!==identity.userId||uuid(o.session_id,"sessionId")!==identity.sessionId)
    throw new AiContextError("denied");
  return {...identity,workspaceId,role:choice(o.role,["owner","admin","manager","member","viewer"],"role")};
}

export async function withContextReadOnly<T>(pool:AiContextPool,operation:(client:AiContextClient)=>Promise<T>):Promise<T>{
  let client:AiContextClient;
  try{client=await pool.connect();}catch{throw new AiContextError("unavailable");}
  let began=false,discard=false;
  try{
    // READ COMMITTED permits a fresh final authorization check; not a single repeatable data snapshot.
    await client.query("BEGIN ISOLATION LEVEL READ COMMITTED READ ONLY");began=true;
    await client.query("SET LOCAL statement_timeout = '10s'");
    await client.query("SET LOCAL lock_timeout = '2s'");
    const guard=await client.query("SELECT current_setting('transaction_read_only') AS read_only");
    if(guard.rows.length!==1||guard.rows[0].read_only!=="on") throw new AiContextError("unavailable");
    const result=await operation(client);
    const finalGuard=await client.query("SELECT current_setting('transaction_read_only') AS read_only");
    if(finalGuard.rows.length!==1||finalGuard.rows[0].read_only!=="on") throw new AiContextError("unavailable");
    return result;
  }catch(e){
    if(!began) discard=true;
    if(e instanceof AiContextError) throw e;
    throw new AiContextError("unavailable");
  }finally{
    if(began){
      try{await client.query("ROLLBACK");}
      catch{discard=true;}
    }
    try{client.release(discard);}catch{throw new AiContextError("unavailable");}
    if(discard) throw new AiContextError("unavailable");
  }
}
