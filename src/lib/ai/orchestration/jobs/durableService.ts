import "server-only";
import type { Pool, PoolClient } from "pg";
import { choice, flag, integer, record, uuid } from "../registry/metadata";
import { instant, requireCurrentContext } from "../policy/engine";
import { FIXTURES, JOB_KIND, MAX_ATTEMPTS, MAX_JOBS, parseRef, parseRequest, requireWorker } from "./contracts";
import type { JobSnapshot } from "./contracts";

export const DURABLE_JOB_POLICY = "synthetic-aio8b-v1";
export const DURABLE_FIXTURE_DB = /^opossum_aio8d_db_[0-9a-f]{12}$/;
const STATUSES=["queued","leased","running","retry_wait","completed","failed","cancelled","expired","reconciliation_required"] as const;
const REASONS=["deadline","lease_lost_before_start","running_lease_or_authority_lost","retry_limit","retry_past_deadline","fixture_transient_no_effect",
  "fixture_permanent_no_effect","fixture_ambiguous","cancelled_before_start","cancel_requested","confirmed_no_effect","delegation_revoked",
  "reconciled_completed","reconciled_no_effect"] as const;
export type DurableErrorCode="invalid_input"|"denied"|"conflict"|"unavailable"|"invalid_receipt"|"commit_unknown";
export class DurableJobError extends Error {
  constructor(readonly code:DurableErrorCode){super("Synthetic durable job "+code+".");this.name="DurableJobError";}
}
const fail=(code:DurableErrorCode):never=>{throw new DurableJobError(code);};
function validate<T>(fn:()=>T,code:DurableErrorCode="invalid_input"):T{
  try{return fn();}catch(e){if(e instanceof DurableJobError)throw e;return fail(code);}
}
const id=(x:unknown)=>uuid(x,"identity");
const integerReceipt=(x:unknown,min:number,max:number)=>integer(typeof x==="string"&&/^\d+$/.test(x)?Number(x):x,"number",min,max);
const date=(x:unknown)=>instant(x instanceof Date?x.toISOString():x);
const optionalDate=(x:unknown)=>x===null?null:date(x);
const optionalId=(x:unknown)=>x===null?null:id(x);
function mapped(e:unknown):DurableJobError{
  if(e instanceof DurableJobError)return e;
  const code=typeof e==="object"&&e!==null&&"code" in e?String(e.code):"";
  if(code==="42501")return new DurableJobError("denied");
  if(["23505","23503","23514","40001","40P01","55P03"].includes(code))return new DurableJobError("conflict");
  return new DurableJobError("unavailable");
}
export type DurableLease=Readonly<{version:1;kind:"synthetic.durable_lease";store:string;workspaceId:string;jobId:string;workerId:string;leaseId:string;fence:number}>;
export type DurableSnapshot=Readonly<JobSnapshot & {policyVersion:typeof DURABLE_JOB_POLICY;delegationRevokedAt:string|null;reviewerId:string|null}>;
export type DurableClaim=Readonly<{job:DurableSnapshot;token:DurableLease}>;
export type WorkerTick=Readonly<{outcome:"idle";liveExecutionAllowed:false}|
 {outcome:"settled";job:DurableSnapshot;liveExecutionAllowed:false}|
 {outcome:"stopped";stage:"claim"|"start"|"settle";code:DurableErrorCode;recoveryRequired:true;liveExecutionAllowed:false}>;
export interface DurableDependencies{
 readonly pool:Pick<Pool,"connect">;
 readonly database:string;
 readonly workspaceId:string;
}
const COLS="workspace_id,job_id,creator_id,policy_version,kind,fixture,created_at,not_before,deadline_at,available_at,delegation_revoked_at,status,revision,attempts,fence,worker_id,lease_id,lease_expires_at,cancel_requested,reason,result,reviewer_id";
const KEYS=COLS.split(",");
function parseRow(raw:unknown,workspace:string,database:string):{job:DurableSnapshot;token:DurableLease|null}{
  return validate(()=>{
    const r=record(raw,"job receipt",KEYS);
    const w=id(r.workspace_id),jobId=id(r.job_id),creatorId=id(r.creator_id),status=choice(r.status,STATUSES,"status"),
      revision=integerReceipt(r.revision,1,Number.MAX_SAFE_INTEGER),attempts=integerReceipt(r.attempts,0,MAX_ATTEMPTS),
      fence=integerReceipt(r.fence,0,MAX_ATTEMPTS),workerId=optionalId(r.worker_id),leaseId=optionalId(r.lease_id),
      leaseExpiresAt=optionalDate(r.lease_expires_at),createdAt=date(r.created_at),notBefore=date(r.not_before),
      deadlineAt=date(r.deadline_at),availableAt=date(r.available_at),reviewerId=optionalId(r.reviewer_id),
      result=r.result===null?null:choice(r.result,["fixture_verified","reconciled_completed"],"result"),
      reason=r.reason===null?null:choice(r.reason,REASONS,"reason");
    if(w!==workspace||r.policy_version!==DURABLE_JOB_POLICY||r.kind!==JOB_KIND||fence!==attempts||
      createdAt>notBefore||availableAt<notBefore||deadlineAt<=notBefore||
      Date.parse(notBefore)-Date.parse(createdAt)>900000||Date.parse(deadlineAt)-Date.parse(createdAt)>1800000||
      (status==="completed")!==(result!==null)||reviewerId===creatorId||
      (reviewerId!==null&&!["completed","failed","cancelled"].includes(status)))fail("invalid_receipt");
    const leased=status==="leased"||status==="running";
    if(leased?(!workerId||!leaseId||!leaseExpiresAt||fence<1||leaseExpiresAt>deadlineAt):
      (workerId!==null||leaseId!==null||leaseExpiresAt!==null))fail("invalid_receipt");
    const request=parseRequest({version:1,requestId:jobId,kind:JOB_KIND,fixture:choice(r.fixture,FIXTURES,"fixture"),notBefore,deadlineAt});
    const job:DurableSnapshot=Object.freeze({jobId,workspaceId:w,creatorId,request,status,createdAt,availableAt,revision,attempts,fence,
      cancelRequested:flag(r.cancel_requested,"cancelled"),leaseExpiresAt,result,reason,reviewerId,delegationRevokedAt:optionalDate(r.delegation_revoked_at),
      policyVersion:DURABLE_JOB_POLICY,syntheticOnly:true,liveExecutionAllowed:false});
    const token:DurableLease|null=leased?Object.freeze({version:1,kind:"synthetic.durable_lease",store:database,workspaceId:w,jobId,workerId:workerId!,leaseId:leaseId!,fence}):null;
    return {job,token};
  },"invalid_receipt");
}
function parseToken(raw:unknown,db:string,w:string,worker:string):DurableLease{
  return validate(()=>{
    const r=record(raw,"durable lease",["version","kind","store","workspaceId","jobId","workerId","leaseId","fence"]);
    if(r.version!==1||r.kind!=="synthetic.durable_lease"||r.store!==db||id(r.workspaceId)!==w||id(r.workerId)!==worker)fail("denied");
    return {version:1,kind:"synthetic.durable_lease",store:db,workspaceId:w,workerId:worker,jobId:id(r.jobId),leaseId:id(r.leaseId),fence:integer(r.fence,"fence",1,MAX_ATTEMPTS)};
  });
}
const GUARD=`SELECT current_database() db,current_user role,session_user login,host(inet_server_addr()) host,
 inet_server_port() port,current_setting('server_version_num')::int version,r.rolsuper,r.rolbypassrls,r.rolcreaterole,
 pg_get_userbyid(d.datdba) owner FROM pg_roles r JOIN pg_database d ON d.datname=current_database() WHERE r.rolname=current_user`;
/** The only supported DB is a fresh named AIO.8D disposable database owned by opossum_dev_user.
 * No production database, public route, business adapter, service credential or arbitrary callback. */
class Transactions{
  readonly db:string;readonly workspace:string;readonly pool:DurableDependencies["pool"];
  constructor(deps:DurableDependencies){
    this.db=validate(()=>{if(typeof deps.database!=="string"||!DURABLE_FIXTURE_DB.test(deps.database))return fail("denied");return deps.database;});
    this.workspace=validate(()=>id(deps.workspaceId));this.pool=deps.pool;
  }
  async one(c:PoolClient,sql:string,values:unknown[]=[]):Promise<Record<string,unknown>>{
    const r=await c.query(sql,values);if(r.rows.length!==1)return fail("invalid_receipt");return r.rows[0];
  }
  async now(c:PoolClient):Promise<string>{
    const r=await this.one(c,"SELECT clock_timestamp() AS now");return validate(()=>date(r.now),"invalid_receipt");
  }
  async execute<T>(operation:(c:PoolClient)=>Promise<T>):Promise<T>{
    let c:PoolClient;try{c=await this.pool.connect();}catch{return fail("unavailable");}
    let begun=false,discard=false,committing=false;
    try{
      const g=await this.one(c,GUARD);
      if(g.db!==this.db||g.role!=="opossum_dev_user"||g.login!==g.role||g.owner!==g.role||g.host!=="127.0.0.1"||g.port!==5432||
       typeof g.version!=="number"||g.version<160000||g.version>=170000||g.rolsuper!==false||g.rolbypassrls!==false||g.rolcreaterole!==false){
        discard=true;return fail("denied");
      }
      await c.query("BEGIN ISOLATION LEVEL READ COMMITTED");begun=true;
      await c.query("SET LOCAL search_path=pg_catalog,public; SET LOCAL row_security=on; SET LOCAL statement_timeout='15s'; SET LOCAL lock_timeout='5s'; SET LOCAL idle_in_transaction_session_timeout='30s'");
      // Acquire queue anchor before any authorization row locks, consistent with migration 087.
      await c.query("SELECT public.ai_job_lock($1)",[this.workspace]);
      const fixture=await this.one(c,"SELECT EXISTS(SELECT 1 FROM public.workspaces WHERE id=$1 AND slug='aio8d-synthetic-'||id::text) AS ok",[this.workspace]);
      if(fixture.ok!==true)return fail("denied");
      const result=await operation(c);
      await c.query("SET CONSTRAINTS ALL IMMEDIATE");
      committing=true;
      const commit=await c.query("COMMIT");
      if(commit.command!=="COMMIT")return fail("commit_unknown");
      begun=false;committing=false;return result;
    }catch(e){
      if(committing){discard=true;return fail("commit_unknown");}
      if(!begun||e instanceof DurableJobError&&e.code==="invalid_receipt")discard=true;
      throw mapped(e);
    }finally{
      if(begun){try{await c.query("ROLLBACK");}catch{discard=true;}}
      c.release(discard?new Error("Discard synthetic job connection"):undefined);
    }
  }
  async row(c:PoolClient,source:string,params:unknown[]):Promise<{job:DurableSnapshot;token:DurableLease|null}>{
    return parseRow(await this.one(c,"SELECT "+COLS+" FROM "+source,params),this.workspace,this.db);
  }
}
export class SyntheticDurableHumanService{
  readonly #tx:Transactions;readonly #user:string;readonly #session:string;
  constructor(deps:DurableDependencies,identity:unknown){
    this.#tx=new Transactions(deps);
    const r=validate(()=>record(identity,"trusted fixture identity",["userId","sessionId"]));
    this.#user=validate(()=>id(r.userId));this.#session=validate(()=>id(r.sessionId));
  }
  async #auth(c:PoolClient,evidence:unknown,required:0|2,owner=false){
    const now=await this.#tx.now(c);
    const ctx=validate(()=>requireCurrentContext(evidence,now,this.#tx.workspace,required),"denied");
    if(ctx.principal.userId!==this.#user||ctx.sessionId!==this.#session||(owner&&ctx.principal.role!=="owner"))fail("denied");
    const row=await this.#tx.one(c,`SELECT public.ai_job_actor($1,$2,$3,$4) AND EXISTS(
      SELECT 1 FROM public.users u JOIN public.workspace_members m ON m.user_id=u.id
      WHERE u.id=$2 AND u.email=u.id::text||'@aio8d.invalid' AND m.workspace_id=$1 AND m.role=$5) AS ok`,
      [this.#tx.workspace,this.#user,this.#session,owner,ctx.principal.role]);
    if(row.ok!==true)fail("denied");
  }
  async enqueue(raw:unknown,evidence:unknown):Promise<DurableSnapshot>{
    const req=validate(()=>parseRequest(raw));
    return this.#tx.execute(async c=>{
      await this.#auth(c,evidence,2);
      const {job}=await this.#tx.row(c,"public.ai_job_enqueue($1,$2,$3,$4,$5,$6,$7)",
        [this.#tx.workspace,this.#user,this.#session,req.requestId,req.fixture,req.notBefore,req.deadlineAt]);
      if(job.jobId!==req.requestId||job.creatorId!==this.#user||job.request.fixture!==req.fixture||job.request.notBefore!==req.notBefore||
        job.request.deadlineAt!==req.deadlineAt)fail("invalid_receipt");
      await this.#auth(c,evidence,2);return job;
    });
  }
  async inspect(raw:unknown,evidence:unknown):Promise<DurableSnapshot>{
    const jobId=validate(()=>id(raw));
    return this.#tx.execute(async c=>{
      await this.#auth(c,evidence,0);
      const r=await c.query("SELECT "+COLS+" FROM public.ai_jobs WHERE workspace_id=$1 AND job_id=$2 AND creator_id=$3",[this.#tx.workspace,jobId,this.#user]);
      if(!r.rows.length)return fail("denied");if(r.rows.length!==1)return fail("invalid_receipt");
      const {job}=parseRow(r.rows[0],this.#tx.workspace,this.#tx.db);
      if(job.jobId!==jobId||job.creatorId!==this.#user)fail("invalid_receipt");
      await this.#auth(c,evidence,0);return job;
    });
  }
  async review(raw:unknown,actionValue:unknown,evidence:unknown):Promise<DurableSnapshot>{
    const ref=validate(()=>parseRef(raw)),action=validate(()=>choice(actionValue,["cancel","revoke","confirm_completed","confirm_no_effect"],"review"));
    const owner=action==="confirm_completed"||action==="confirm_no_effect";
    return this.#tx.execute(async c=>{
      await this.#auth(c,evidence,2,owner);
      const {job}=await this.#tx.row(c,"public.ai_job_review($1,$2,$3,$4,$5,$6)",
        [this.#tx.workspace,this.#user,this.#session,ref.jobId,ref.revision,action]);
      if(job.jobId!==ref.jobId||job.revision!==ref.revision+1||
        (owner?(job.reviewerId!==this.#user||job.creatorId===this.#user||!["completed","failed","cancelled"].includes(job.status)):
        (job.creatorId!==this.#user||!job.cancelRequested||!["running","cancelled","reconciliation_required"].includes(job.status))))fail("invalid_receipt");
      if(owner&&(action==="confirm_completed"?job.status!=="completed":job.status==="completed"))fail("invalid_receipt");
      if(action==="revoke"&&job.delegationRevokedAt===null)fail("invalid_receipt");
      await this.#auth(c,evidence,2,owner);return job;
    });
  }
}
export class SyntheticDurableWorkerService{
  readonly #tx:Transactions;readonly #worker:string;
  constructor(deps:DurableDependencies,workerId:unknown){this.#tx=new Transactions(deps);this.#worker=validate(()=>id(workerId));}
  async #auth(c:PoolClient,evidence:unknown){
    const now=await this.#tx.now(c);
    validate(()=>requireWorker(evidence,this.#tx.workspace,new Set([this.#worker]),now),"denied");
    const r=await this.#tx.one(c,"SELECT public.ai_job_worker($1,$2) AS ok",[this.#tx.workspace,this.#worker]);
    if(r.ok!==true)fail("denied");
  }
  async claim(evidence:unknown):Promise<DurableClaim|null>{
    return this.#tx.execute(async c=>{
      await this.#auth(c,evidence);
      const r=await this.#tx.one(c,"SELECT "+COLS+" FROM public.ai_job_claim($1,$2)",[this.#tx.workspace,this.#worker]);
      if(Reflect.ownKeys(r).length===KEYS.length&&KEYS.every(k=>Object.hasOwn(r,k)&&r[k]===null)){await this.#auth(c,evidence);return null;}
      const {job,token}=parseRow(r,this.#tx.workspace,this.#tx.db);
      if(!token||token.workerId!==this.#worker||job.status!=="leased")return fail("invalid_receipt");
      await this.#auth(c,evidence);return Object.freeze({job,token});
    });
  }
  async #advance(raw:unknown,evidence:unknown,action:"start"|"run_fixture"):Promise<DurableSnapshot>{
    const t=parseToken(raw,this.#tx.db,this.#tx.workspace,this.#worker);
    return this.#tx.execute(async c=>{
      await this.#auth(c,evidence);
      const {job,token}=await this.#tx.row(c,"public.ai_job_advance($1,$2,$3,$4,$5,$6)",
        [this.#tx.workspace,this.#worker,t.jobId,t.leaseId,t.fence,action]);
      if(job.jobId!==t.jobId||job.fence!==t.fence||(action==="start"?
        (job.status!=="running"||!token||token.leaseId!==t.leaseId||token.workerId!==this.#worker):
        (token!==null||!["completed","retry_wait","failed","cancelled","expired","reconciliation_required"].includes(job.status))))fail("invalid_receipt");
      await this.#auth(c,evidence);return job;
    });
  }
  start(token:unknown,evidence:unknown){return this.#advance(token,evidence,"start");}
  runFixture(token:unknown,evidence:unknown){return this.#advance(token,evidence,"run_fixture");}
  async maintain(evidence:unknown):Promise<number>{
    return this.#tx.execute(async c=>{
      await this.#auth(c,evidence);
      const row=await this.#tx.one(c,"SELECT public.ai_job_maintain($1,$2) AS changed",[this.#tx.workspace,this.#worker]);
      const count=validate(()=>integerReceipt(row.changed,0,MAX_JOBS),"invalid_receipt");
      await this.#auth(c,evidence);return count;
    });
  }
  /** Single bounded tick. No timers, no real adapter, no automatic retry of unknown commits. */
  async runOne(evidence:unknown):Promise<WorkerTick>{
    let stage:"claim"|"start"|"settle"="claim";
    try{
      const claim=await this.claim(evidence);
      if(!claim)return Object.freeze({outcome:"idle",liveExecutionAllowed:false});
      stage="start";await this.start(claim.token,evidence);
      stage="settle";const job=await this.runFixture(claim.token,evidence);
      return Object.freeze({outcome:"settled",job,liveExecutionAllowed:false});
    }catch(e){return Object.freeze({outcome:"stopped",stage,code:mapped(e).code,recoveryRequired:true,liveExecutionAllowed:false});}
  }
}
