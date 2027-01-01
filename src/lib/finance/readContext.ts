import {FinanceReadError,decodeFoundation,uuid,type Overview} from "./contracts";
import {readOverview,type FinanceReadClient} from "./readOverview";
import {FOUNDATION_SQL} from "./queries";
import {readProjectRegister,readProjectDetail,PerformanceReadError,type RegisterRequest} from "./readProjectPerformance";

import {createFinancialPlanningService,PlanningServiceError} from "./financialPlanningService";
import {PlanningContractError} from "./financialPlanning";

const authorized: unique symbol = Symbol("finance-authorized");
export type AuthorizedFinanceScope=Readonly<{workspaceId:string;role:"owner"|"admin";[authorized]:true}>;
export type AccessCode="AUTH_REQUIRED"|"WORKSPACE_BIND_REQUIRED"|"FINANCE_FORBIDDEN"|"WORKSPACE_MISMATCH";
export class FinanceAccessError extends Error {
  constructor(public readonly code:AccessCode){super(code);this.name="FinanceAccessError";}
}
export interface ReadConnection extends FinanceReadClient {release(destroy?:boolean):void}
export interface ReadDependencies {
  connect():Promise<ReadConnection>;
  boundWorkspaceId(sessionId:string):Promise<string|null>;
}
export const AUTH_SQL=`
SELECT s.id::text AS session_id, s.user_id::text AS user_id,
       CASE WHEN w.id IS NULL THEN NULL ELSE wm.role END AS role
FROM public.user_sessions s
JOIN public.users u ON u.id=s.user_id AND u.status='active'
LEFT JOIN public.workspace_members wm ON wm.user_id=s.user_id
  AND wm.workspace_id=$2::uuid AND wm.status='active'
LEFT JOIN public.workspaces w ON w.id=wm.workspace_id AND w.status='active'
WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
`;
const BEGIN="BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY";
const SETTINGS=["SET LOCAL statement_timeout = '5000ms'","SET LOCAL lock_timeout = '1000ms'","SET LOCAL idle_in_transaction_session_timeout = '10000ms'","SET LOCAL search_path = pg_catalog"];
async function transaction<T>(deps:ReadDependencies,fn:(c:ReadConnection)=>Promise<T>):Promise<T>{
  let c:ReadConnection;
  try{c=await deps.connect()}catch{throw new FinanceReadError("SOURCE_UNAVAILABLE")}
  let destroy=false,started=false;
  try{
    await c.query(BEGIN,[]);started=true;
    for(const sql of SETTINGS)await c.query(sql,[]);
    return await fn(c);
  }catch(e){
    if(!started)destroy=true;
    if(e instanceof FinanceAccessError||e instanceof FinanceReadError||e instanceof PerformanceReadError||e instanceof PlanningServiceError||e instanceof PlanningContractError)throw e;
    throw new FinanceReadError("SOURCE_UNAVAILABLE");
  }finally{
    if(started){
      try{await c.query("ROLLBACK",[])}
      catch{destroy=true;try{c.release(true)}catch{/* fail closed */}throw new FinanceReadError("SOURCE_UNAVAILABLE")}
    }
    try{c.release(destroy)}catch{throw new FinanceReadError("SOURCE_UNAVAILABLE")}
  }
}
type Identity=Readonly<{sessionId:string;userId:string;scope:AuthorizedFinanceScope}>;
async function authorize(c:ReadConnection,deps:ReadDependencies,hash:string,workspaceId:string):Promise<Identity>{
  const r=await c.query(AUTH_SQL,[hash,workspaceId]);
  if(!r||!Array.isArray(r.rows)||r.rows.length>1)throw new FinanceReadError("INVALID_SOURCE_RESULT");
  if(r.rows.length===0)throw new FinanceAccessError("AUTH_REQUIRED");
  const v=r.rows[0];
  if(!v||typeof v!=="object")throw new FinanceReadError("INVALID_SOURCE_RESULT");
  const row=v as Record<string,unknown>;
  if(!uuid(row.session_id)||!uuid(row.user_id))throw new FinanceReadError("INVALID_SOURCE_RESULT");
  const binding=await deps.boundWorkspaceId(row.session_id);
  if(!binding)throw new FinanceAccessError("WORKSPACE_BIND_REQUIRED");
  if(binding!==workspaceId)throw new FinanceAccessError("WORKSPACE_MISMATCH");
  if(row.role!=="owner"&&row.role!=="admin")throw new FinanceAccessError("FINANCE_FORBIDDEN");
  return {sessionId:row.session_id,userId:row.user_id,scope:{workspaceId,role:row.role,[authorized]:true}};
}
// Only the cookie adapter may supply the already hashed token. No client-provided
// IDs or roles can enter this boundary. Never export a scope constructor.
export async function authorizedOverview(deps:ReadDependencies,hash:string,workspaceId:string):Promise<Overview>{
  if(!/^[a-f0-9]{64}$/.test(hash))throw new FinanceAccessError("AUTH_REQUIRED");
  if(!uuid(workspaceId)||workspaceId!==workspaceId.toLowerCase())throw new FinanceReadError("READ_CONTEXT_REQUIRED");
  const first=await transaction(deps,async c=>{
    const identity=await authorize(c,deps,hash,workspaceId);
    const overview=await readOverview(c,identity.scope);
    return {identity,overview};
  });
  await transaction(deps,async c=>{
    const fresh=await authorize(c,deps,hash,workspaceId);
    if(fresh.sessionId!==first.identity.sessionId||fresh.userId!==first.identity.userId)throw new FinanceAccessError("AUTH_REQUIRED");
    if(fresh.scope.role!==first.identity.scope.role)throw new FinanceAccessError("FINANCE_FORBIDDEN");
  });
  return first.overview;
}


// FIN.4D: the existing private authentication/transaction boundary is reused.
// No client-supplied role or workspace binding is accepted.
async function assertInactiveFoundation(c:ReadConnection):Promise<void>{
  const r=await c.query(FOUNDATION_SQL,[]);
  if(!r||!Array.isArray(r.rows)||r.rows.length!==1)throw new FinanceReadError("INVALID_SOURCE_RESULT");
  if(decodeFoundation(r.rows[0]).state!=="installed_inactive")throw new FinanceReadError("INCONSISTENT_FOUNDATION");
}
async function authorizedProjectRead<T>(deps:ReadDependencies,hash:string,workspaceId:string,load:(c:ReadConnection,s:AuthorizedFinanceScope)=>Promise<T>):Promise<T>{
  if(typeof hash!=="string"||!/^[a-f0-9]{64}$/.test(hash))throw new FinanceAccessError("AUTH_REQUIRED");
  if(!uuid(workspaceId)||workspaceId!==workspaceId.toLowerCase())throw new FinanceReadError("READ_CONTEXT_REQUIRED");
  const first=await transaction(deps,async c=>{
    const identity=await authorize(c,deps,hash,workspaceId);
    await assertInactiveFoundation(c);
    const result=await load(c,identity.scope);
    return {identity,result};
  });
  await transaction(deps,async c=>{
    const fresh=await authorize(c,deps,hash,workspaceId);
    if(fresh.sessionId!==first.identity.sessionId||fresh.userId!==first.identity.userId)throw new FinanceAccessError("AUTH_REQUIRED");
    if(fresh.scope.role!==first.identity.scope.role)throw new FinanceAccessError("FINANCE_FORBIDDEN");
    await assertInactiveFoundation(c);
  });
  return first.result;
}
export async function authorizedProjectRegister(deps:ReadDependencies,hash:string,workspaceId:string,req:RegisterRequest){
  return authorizedProjectRead(deps,hash,workspaceId,(c,s)=>readProjectRegister(c,s,req));
}
export async function authorizedProjectDetail(deps:ReadDependencies,hash:string,workspaceId:string,projectId:string){
  return authorizedProjectRead(deps,hash,workspaceId,(c,s)=>readProjectDetail(c,s,projectId));
}

// FIN.5E: evaluate within the existing authenticated, read-only snapshot.
// The private authorizedProjectRead boundary performs fresh identity, selected
// workspace, role and inactive-foundation checks AFTER the calculation.
export type PlanningReadRequest={kind:"prepare"}|{kind:"evaluate";input:unknown};
export async function authorizedFinancialPlanning(deps:ReadDependencies,hash:string,workspaceId:string,projectId:string,request:PlanningReadRequest){
  if(!uuid(projectId)||projectId!==projectId.toLowerCase())throw new FinanceReadError("READ_CONTEXT_REQUIRED");
  if(!request||!["prepare","evaluate"].includes(request.kind))throw new PlanningServiceError("INVALID_REQUEST");
  return authorizedProjectRead(deps,hash,workspaceId,async(c,s)=>{
    // Acquire from the authorized source, never from the request body.
    // Read outside the generic service loader to retain typed source failures.
    const detail=await readProjectDetail(c,s,projectId);
    const planning=createFinancialPlanningService(async scope=>{
      if(scope.workspaceId!==s.workspaceId||scope.projectId!==projectId)throw new FinanceReadError("READ_CONTEXT_REQUIRED");
      return detail;
    });
    const scope={workspaceId:s.workspaceId,projectId};
    return request.kind==="prepare"?planning.prepare(scope):planning.evaluate(scope,request.input);
  });
}
