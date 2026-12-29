import {randomUUID} from "node:crypto";
import type {Pool,PoolClient,QueryResultRow} from "pg";
import {parseAiRequest,parseAiContextEnvelope,canTransitionAiRun,parseAiRunState} from "../contracts/validation";
import {parseAiContextIdentity} from "../context/contracts";
import {choice,integer,metadataKey,record,uuid} from "../registry/metadata";
import type {AiContextSource} from "../contracts/core";

export class AiPersistenceError extends Error {
  constructor(readonly code:"invalid_input"|"denied"|"conflict"|"unavailable"|"commit_unknown") {super("AI persistence "+code+".");this.name="AiPersistenceError";}
}
const fail=(code:AiPersistenceError["code"]):never=>{throw new AiPersistenceError(code);};
const valid=<T>(fn:()=>T):T=>{try{return fn();}catch(e){if(e instanceof AiPersistenceError)throw e;return fail("invalid_input");}};
const id=(v:unknown)=>uuid(v,"identity");
const version=(v:unknown)=>integer(v,"version",1,Number.MAX_SAFE_INTEGER-1);
const key=(v:unknown)=>metadataKey(v,"metadata");
const obj=(v:unknown,keys:string[])=>record(v,"persistence command",keys);
const body=(v:unknown):string=>{if(typeof v!=="string"||!v.trim()||v.includes("\u0000")||Buffer.byteLength(v,"utf8")>64000||Buffer.from(v,"utf8").toString("utf8")!==v) return fail("invalid_input");return v;};
const seq=(v:unknown):number=>{const n=typeof v==="string"&&/^\d+$/.test(v)?Number(v):v;return version(n);};
export const SYNTHETIC_RETENTION_POLICY="synthetic-aio5d-v1";
export type PersistencePool=Pick<Pool,"connect">;
export interface PersistenceDependencies {
  readonly pool:PersistencePool;
  /** Trusted server identity, never accepted from a browser/model command. */
  readonly identity:{readonly userId:string;readonly sessionId:string};
  readonly workspaceId:string;
  readonly selectedWorkspace:(client:PoolClient)=>Promise<string|null>;
  /** Independently verify source-level authorization and classification. No default permissive resolver. */
  readonly authorizeSources?:(client:PoolClient,workspaceId:string,sources:readonly AiContextSource[])=>Promise<boolean>;
}
const AUTH=`SELECT w.id::text AS workspace_id,u.id::text AS user_id,s.id::text AS session_id,m.role::text AS role
FROM public.workspaces w JOIN public.workspace_members m ON m.workspace_id=w.id
JOIN public.users u ON u.id=m.user_id JOIN public.user_sessions s ON s.user_id=u.id
WHERE w.id=$1 AND u.id=$2 AND s.id=$3 AND w.status='active' AND m.status='active' AND u.status='active'
 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
 AND w.slug='aio5d-synthetic-'||w.id::text AND u.email=u.id::text||'@aio5d.invalid'
FOR SHARE OF w,m,u,s`;
const GUC=`SELECT current_setting('opossum.ai_workspace_id',true) AS w,current_setting('opossum.ai_user_id',true) AS u,current_setting('opossum.ai_session_id',true) AS s`;
function mapError(e:unknown):AiPersistenceError{
  if(e instanceof AiPersistenceError)return e;
  const c=typeof e==="object"&&e!==null&&"code" in e?e.code:null;
  if(c==="42501")return new AiPersistenceError("denied");
  if(["23505","23503","23514","40001","40P01","55P03"].includes(String(c)))return new AiPersistenceError("conflict");
  return new AiPersistenceError("unavailable");
}
/** Staged synthetic-only service. Runtime pool is trusted server configuration, not a public parameter.
 * No raw SQL endpoint. Current invoker role requires core row-lock permissions, so production is disabled. */
export class AiPersistenceService {
  private readonly identity;private readonly workspace:string;
  constructor(private readonly deps:PersistenceDependencies){
    this.identity=valid(()=>parseAiContextIdentity(deps.identity));this.workspace=valid(()=>id(deps.workspaceId));
  }
  private async auth(c:PoolClient){
    if(await this.deps.selectedWorkspace(c)!==this.workspace)fail("denied");
    const r=await c.query(AUTH,[this.workspace,this.identity.userId,this.identity.sessionId]);
    const a=r.rows[0];if(r.rows.length!==1||a.workspace_id!==this.workspace||a.user_id!==this.identity.userId||a.session_id!==this.identity.sessionId||!['owner','admin','manager','member','viewer'].includes(a.role))fail("denied");
    return a.role as string;
  }
  private async transaction<T>(operation:(c:PoolClient)=>Promise<T>):Promise<T>{
    let c:PoolClient;try{c=await this.deps.pool.connect();}catch{return fail("unavailable");}
    let started=false,discard=false,committing=false,committed=false;
    try{
      // Check target before writes; reject an unexpected or privileged connection. Never use primary.
      const g=(await c.query(`SELECT current_database() AS db,current_user AS role,session_user AS login,host(inet_server_addr()) AS host,inet_server_port() AS port,r.rolsuper,r.rolbypassrls FROM pg_roles r WHERE r.rolname=current_user`)).rows[0];
      if(!g||!(g.db==='opossum_dev_migration_test'||/^opossum_aio5d_db_[0-9a-f]{12}$/.test(g.db))||g.host!=='127.0.0.1'||g.port!==5432||g.role!=='opossum_dev_user'||g.login!==g.role||g.rolsuper||g.rolbypassrls){discard=true;return fail("denied");}
      const clean=(await c.query(GUC)).rows[0];if(!clean||[clean.w,clean.u,clean.s].some(x=>x!==null&&x!=="")){discard=true;return fail("denied");}
      await c.query("BEGIN ISOLATION LEVEL READ COMMITTED");started=true;
      await c.query("SET LOCAL search_path=pg_catalog,public; SET LOCAL row_security=on; SET LOCAL statement_timeout='15s'; SET LOCAL lock_timeout='5s'; SET LOCAL idle_in_transaction_session_timeout='30s'");
      const role=await this.auth(c);
      await c.query("SELECT set_config('opossum.ai_workspace_id',$1,true),set_config('opossum.ai_user_id',$2,true),set_config('opossum.ai_session_id',$3,true)",[this.workspace,this.identity.userId,this.identity.sessionId]);
      const result=await operation(c);
      await c.query("SET CONSTRAINTS ALL IMMEDIATE");
      if(await this.auth(c)!==role)fail("denied");
      committing=true;await c.query("COMMIT");started=false;committing=false;committed=true;
      const end=(await c.query(GUC)).rows[0];if(!end||[end.w,end.u,end.s].some(x=>x!==null&&x!=="")){discard=true;return fail("commit_unknown");}
      return result;
    }catch(e){if(committing||committed){discard=true;throw new AiPersistenceError("commit_unknown");}if(!started)discard=true;throw mapError(e);}
    finally{if(started){try{await c.query("ROLLBACK");}catch{discard=true;}}try{c.release(discard);}catch{/* never retry a potentially committed mutation */}}
  }
  private async one(c:PoolClient,sql:string,params:unknown[]):Promise<QueryResultRow>{const r=await c.query(sql,params);if(r.rows.length!==1)return fail("conflict");return r.rows[0];}
  private async conversation(c:PoolClient,conversationId:string){
    const r=await c.query("SELECT id,lifecycle_status,next_message_sequence,row_version FROM public.ai_conversations WHERE workspace_id=$1 AND id=$2 AND owner_user_id=$3 FOR UPDATE",[this.workspace,conversationId,this.identity.userId]);
    if(r.rows.length!==1)return fail("denied");return r.rows[0];
  }
  private async runLock(c:PoolClient,runId:string){
    const r=await c.query("SELECT conversation_id FROM public.ai_runs WHERE workspace_id=$1 AND id=$2 AND actor_user_id=$3",[this.workspace,runId,this.identity.userId]);
    if(r.rows.length!==1)return fail("denied");const conversationId=r.rows[0].conversation_id as string;
    const conversation=await this.conversation(c,conversationId);
    const run=await this.one(c,"SELECT id,conversation_id,state,state_version,terminal_at FROM public.ai_runs WHERE workspace_id=$1 AND id=$2 AND conversation_id=$3 FOR UPDATE",[this.workspace,runId,conversationId]);
    return {conversation,run,conversationId};
  }
  private async append(c:PoolClient,conversationId:string,sequence:number,text:string,role:"user"|"assistant",requestKey:string|null){
    const messageId=randomUUID();await c.query("INSERT INTO public.ai_messages(workspace_id,conversation_id,id,sequence_no,role,actor_user_id,request_key) VALUES($1,$2,$3,$4,$5,$6,$7)",[this.workspace,conversationId,messageId,sequence,role,role==="user"?this.identity.userId:null,requestKey]);
    await c.query("INSERT INTO public.ai_message_contents(workspace_id,conversation_id,message_id,body,content_format) VALUES($1,$2,$3,$4,'plain_text')",[this.workspace,conversationId,messageId,text]);return messageId;
  }
  async createConversation(raw:unknown){const conversationId=valid(()=>id(obj(raw,["conversationId"]).conversationId));return this.transaction(async c=>{
    const existing=await c.query("SELECT id FROM public.ai_conversations WHERE workspace_id=$1 AND id=$2 AND owner_user_id=$3",[this.workspace,conversationId,this.identity.userId]);
    if(existing.rows.length===1)return {conversationId,replayed:true};
    await c.query("INSERT INTO public.ai_conversations(workspace_id,id,owner_user_id,retention_policy_version) VALUES($1,$2,$3,$4)",[this.workspace,conversationId,this.identity.userId,SYNTHETIC_RETENTION_POLICY]);return {conversationId,replayed:false};
  });}
  async acceptRequest(raw:unknown){const a=valid(()=>{const o=obj(raw,["conversationId","request","policyVersion"]);const request=parseAiRequest(o.request);if(request.mode==="draft")fail("invalid_input");body(request.input);return {conversationId:id(o.conversationId),request,policyVersion:key(o.policyVersion)};});return this.transaction(async c=>{
    // Same workspace/request across conversations serialized before parent lock. Hash collisions only serialize.
    await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",["opossum.ai.request:"+this.workspace+":"+a.request.requestId]);
    const conv=await this.conversation(c,a.conversationId);
    const found=await c.query(`SELECT r.id,r.conversation_id,r.input_message_id,r.task_kind,r.request_mode,r.policy_version,r.state,r.state_version,m.content_state,b.body,b.content_format
FROM public.ai_runs r JOIN public.ai_messages m ON m.workspace_id=r.workspace_id AND m.id=r.input_message_id AND m.conversation_id=r.conversation_id
LEFT JOIN public.ai_message_contents b ON b.workspace_id=m.workspace_id AND b.message_id=m.id AND b.conversation_id=m.conversation_id
WHERE r.workspace_id=$1 AND r.request_id=$2 AND r.actor_user_id=$3`,[this.workspace,a.request.requestId,this.identity.userId]);
    if(found.rows.length){const r=found.rows[0];if(found.rows.length!==1||r.conversation_id!==a.conversationId||r.task_kind!==a.request.task||r.request_mode!==a.request.mode||r.policy_version!==a.policyVersion||r.content_state!=="present"||r.content_format!=="plain_text"||r.body!==a.request.input)fail("conflict");return {runId:r.id as string,messageId:r.input_message_id as string,state:r.state as string,version:seq(r.state_version),replayed:true};}
    if(conv.lifecycle_status!=="active")fail("conflict");
    const messageId=await this.append(c,a.conversationId,seq(conv.next_message_sequence),body(a.request.input),"user",a.request.requestId);const runId=randomUUID();
    await c.query("INSERT INTO public.ai_runs(workspace_id,id,conversation_id,request_id,input_message_id,actor_user_id,task_kind,request_mode,policy_version) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)",[this.workspace,runId,a.conversationId,a.request.requestId,messageId,this.identity.userId,a.request.task,a.request.mode,a.policyVersion]);
    return {runId,messageId,state:"accepted",version:1,replayed:false};
  });}
  async advanceRun(raw:unknown){const a=valid(()=>{const o=obj(raw,["runId","expectedVersion","state","routing"]);const state=choice(o.state,["planning","awaiting_model","validating","failed","cancelled","expired","denied"],"state");let routing:null|{registryVersion:string;providerId:string;modelId:string}=null;if(state==="awaiting_model"){const r=obj(o.routing,["registryVersion","providerId","modelId"]);routing={registryVersion:key(r.registryVersion),providerId:key(r.providerId),modelId:key(r.modelId)};}else if(o.routing!==null)fail("invalid_input");return {runId:id(o.runId),expectedVersion:version(o.expectedVersion),state,routing};});return this.transaction(async c=>{
    const {run}=await this.runLock(c,a.runId);if(seq(run.state_version)!==a.expectedVersion||!canTransitionAiRun(parseAiRunState(run.state),a.state))fail("conflict");
    const r=await this.one(c,`UPDATE public.ai_runs SET state=$3,state_version=state_version+1,registry_version=COALESCE($4,registry_version),provider_id=COALESCE($5,provider_id),model_id=COALESCE($6,model_id) WHERE workspace_id=$1 AND id=$2 AND state_version=$7 RETURNING state,state_version`,[this.workspace,a.runId,a.state,a.routing?.registryVersion??null,a.routing?.providerId??null,a.routing?.modelId??null,a.expectedVersion]);return {state:r.state as string,version:seq(r.state_version)};
  });}
  async completeRun(raw:unknown){const a=valid(()=>{const o=obj(raw,["runId","expectedVersion","output"]);return {runId:id(o.runId),expectedVersion:version(o.expectedVersion),output:body(o.output)};});return this.transaction(async c=>{
    const {run,conversation,conversationId}=await this.runLock(c,a.runId);if(run.state!=="validating"||seq(run.state_version)!==a.expectedVersion||conversation.lifecycle_status!=="active")fail("conflict");
    const messageId=await this.append(c,conversationId,seq(conversation.next_message_sequence),a.output,"assistant",null);
    await this.one(c,"UPDATE public.ai_runs SET state='completed',state_version=state_version+1,output_message_id=$3 WHERE workspace_id=$1 AND id=$2 AND state_version=$4 RETURNING id",[this.workspace,a.runId,messageId,a.expectedVersion]);return {messageId,version:a.expectedVersion+1};
  });}
  async setConversationLifecycle(raw:unknown){const a=valid(()=>{const o=obj(raw,["conversationId","expectedVersion","status"]);return {conversationId:id(o.conversationId),expectedVersion:version(o.expectedVersion),status:choice(o.status,["active","archived"],"status")};});return this.transaction(async c=>{
    const conv=await this.conversation(c,a.conversationId);if(seq(conv.row_version)!==a.expectedVersion||conv.lifecycle_status===a.status)fail("conflict");
    const r=await this.one(c,"UPDATE public.ai_conversations SET lifecycle_status=$3,row_version=row_version+1 WHERE workspace_id=$1 AND id=$2 AND row_version=$4 RETURNING row_version",[this.workspace,a.conversationId,a.status,a.expectedVersion]);return {version:seq(r.row_version),status:a.status};
  });}
  async redactMessage(raw:unknown){const a=valid(()=>{const o=obj(raw,["conversationId","messageId"]);return {conversationId:id(o.conversationId),messageId:id(o.messageId)};});return this.transaction(async c=>{
    await this.conversation(c,a.conversationId);const r=await this.one(c,"SELECT content_state FROM public.ai_messages WHERE workspace_id=$1 AND conversation_id=$2 AND id=$3 FOR UPDATE",[this.workspace,a.conversationId,a.messageId]);if(r.content_state==="redacted")return {redacted:true,replayed:true};
    await this.one(c,"UPDATE public.ai_messages SET content_state='redacted' WHERE workspace_id=$1 AND conversation_id=$2 AND id=$3 RETURNING id",[this.workspace,a.conversationId,a.messageId]);await this.one(c,"DELETE FROM public.ai_message_contents WHERE workspace_id=$1 AND conversation_id=$2 AND message_id=$3 RETURNING message_id",[this.workspace,a.conversationId,a.messageId]);return {redacted:true,replayed:false};
  });}
  async addStep(raw:unknown){const a=valid(()=>{const o=obj(raw,["runId","kind"]);return {runId:id(o.runId),kind:choice(o.kind,["planning","context","routing","model","validation","completion"],"kind")};});return this.transaction(async c=>{
    const {run}=await this.runLock(c,a.runId);if(run.terminal_at!==null)fail("conflict");const n=seq((await this.one(c,"SELECT COALESCE(max(step_sequence),0)+1 AS n FROM public.ai_run_steps WHERE workspace_id=$1 AND run_id=$2",[this.workspace,a.runId])).n);const stepId=randomUUID();await c.query("INSERT INTO public.ai_run_steps(workspace_id,run_id,id,step_sequence,step_kind) VALUES($1,$2,$3,$4,$5)",[this.workspace,a.runId,stepId,n,a.kind]);return {stepId,sequence:n};
  });}
  async advanceStep(raw:unknown){const a=valid(()=>{const o=obj(raw,["runId","stepId","expectedStatus","status","reasonCode"]);const status=choice(o.status,["running","succeeded","failed","cancelled"],"status"),reason=o.reasonCode===null?null:choice(o.reasonCode,["success","cancelled","invalid_input","denied","unavailable","timeout","rate_limited","budget_exceeded","invalid_output","conflict","internal"],"reason");return {runId:id(o.runId),stepId:id(o.stepId),expectedStatus:choice(o.expectedStatus,["pending","running"],"expected status"),status,reason};});return this.transaction(async c=>{
    await this.runLock(c,a.runId);await this.one(c,"UPDATE public.ai_run_steps SET status=$4,reason_code=$5 WHERE workspace_id=$1 AND run_id=$2 AND id=$3 AND status=$6 RETURNING id",[this.workspace,a.runId,a.stepId,a.status,a.reason,a.expectedStatus]);return {status:a.status};
  });}
  async recordSources(raw:unknown){const a=valid(()=>{const o=obj(raw,["runId","envelope"]);const envelope=parseAiContextEnvelope(o.envelope,this.workspace);if(envelope.sources.some(s=>s.scope==="workspace"&&(s.kind==="closeout"||s.sensitivity!=="workspace_private"||id(s.sourceId)!==s.sourceId)))fail("invalid_input");return {runId:id(o.runId),sources:envelope.sources};});return this.transaction(async c=>{
    const {run}=await this.runLock(c,a.runId);if(run.terminal_at!==null)fail("conflict");const authorize=this.deps.authorizeSources;if(!authorize)return fail("denied");if(await authorize(c,this.workspace,a.sources)!==true)fail("denied");let inserted=0;
    for(const s of a.sources){const existing=await c.query("SELECT id,retrieved_at FROM public.ai_context_sources WHERE workspace_id=$1 AND run_id=$2 AND source_scope=$3 AND source_kind=$4 AND source_id=$5 AND observed_revision IS NOT DISTINCT FROM $6::text",[this.workspace,a.runId,s.scope,s.kind,s.sourceId,s.revision??null]);if(existing.rows.length){if(existing.rows.length!==1||new Date(existing.rows[0].retrieved_at).toISOString()!==s.retrievedAt)fail("conflict");continue;}
      const n=seq((await this.one(c,"SELECT COALESCE(max(source_sequence),0)+1 AS n FROM public.ai_context_sources WHERE workspace_id=$1 AND run_id=$2",[this.workspace,a.runId])).n);await c.query("INSERT INTO public.ai_context_sources(workspace_id,run_id,id,source_sequence,source_scope,source_workspace_id,source_kind,source_id,observed_revision,sensitivity,retrieved_at,content_status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)",[this.workspace,a.runId,randomUUID(),n,s.scope,s.scope==="workspace"?this.workspace:null,s.kind,s.sourceId,s.revision??null,s.sensitivity,s.retrievedAt,s.scope==="shared"?"initial_foundation_requires_domain_review":s.kind==="knowledge_record"?"active_workspace_record_unreviewed":"active_project_snapshot"]);inserted++;
    }if(await authorize(c,this.workspace,a.sources)!==true)fail("denied");return {inserted};
  });}
  async readConversation(raw:unknown){const a=valid(()=>{const o=obj(raw,["conversationId","afterSequence","limit"]);return {conversationId:id(o.conversationId),after:integer(o.afterSequence,"cursor",0,Number.MAX_SAFE_INTEGER-1),limit:integer(o.limit,"limit",1,50)};});return this.transaction(async c=>{
    const conv=await this.conversation(c,a.conversationId);const rows=(await c.query(`SELECT m.id,m.sequence_no,m.role,m.content_state,b.body,m.created_at FROM public.ai_messages m LEFT JOIN public.ai_message_contents b ON b.workspace_id=m.workspace_id AND b.conversation_id=m.conversation_id AND b.message_id=m.id WHERE m.workspace_id=$1 AND m.conversation_id=$2 AND m.sequence_no>$3 ORDER BY m.sequence_no LIMIT $4`,[this.workspace,a.conversationId,a.after,a.limit+1])).rows;return {conversationId:a.conversationId,status:conv.lifecycle_status as string,version:seq(conv.row_version),messages:rows.slice(0,a.limit).map(m=>({messageId:m.id as string,sequence:seq(m.sequence_no),role:m.role as string,contentState:m.content_state as string,body:m.body as string|null})),hasMore:rows.length>a.limit};
  });}
  async readRun(raw:unknown){const a=valid(()=>{const o=obj(raw,["runId","afterSequence","limit"]);return {runId:id(o.runId),after:integer(o.afterSequence,"cursor",0,Number.MAX_SAFE_INTEGER-1),limit:integer(o.limit,"limit",1,100)};});return this.transaction(async c=>{
    const {run}=await this.runLock(c,a.runId);const rows=(await c.query("SELECT event_sequence,new_state,previous_state,state_version,reason_code,occurred_at FROM public.ai_run_events WHERE workspace_id=$1 AND run_id=$2 AND event_sequence>$3 ORDER BY event_sequence LIMIT $4",[this.workspace,a.runId,a.after,a.limit+1])).rows;return {runId:a.runId,state:run.state as string,version:seq(run.state_version),events:rows.slice(0,a.limit).map(e=>({sequence:seq(e.event_sequence),state:e.new_state as string,previousState:e.previous_state as string|null,reasonCode:e.reason_code as string})),hasMore:rows.length>a.limit};
  });}
}
