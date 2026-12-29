import "server-only";
import {hashSessionToken} from "../../../auth/session";
import {record,uuid} from "../registry/metadata";
import {AiContextError} from "../context/contracts";
import {withContextReadOnly} from "../context/postgres";
import type {AiContextClient,AiContextPool} from "../context/postgres";
import {DISPOSABLE_PATTERN} from "../commandCenter/previewTarget";

export const ACTIVATION_READINESS=Object.freeze({
 version:1,mode:"isolated_application_readiness",authenticated:true,selectedWorkspaceAuthorized:true,
 syntheticFixtureOnly:true,liveProviderEnabled:false,executionAllowed:false,approvalGranted:false,
 persistenceEnabled:false,commercialBillingEnabled:false,productionActivation:false
} as const);
export type ActivationReadiness=typeof ACTIVATION_READINESS;
export interface ReadinessDependencies{
 readonly pool:AiContextPool;readonly target:string;
 readonly getCookie:()=>Promise<string|null>;readonly getSelection:()=>Promise<string|null>;
}
const deny=()=>{throw new AiContextError("denied");};
const unavailable=()=>{throw new AiContextError("unavailable");};
/** Deliberately narrower than normal workspace selection: no fallback to first membership. */
export function parseExplicitSelection(raw:unknown):Readonly<{sessionId:string;workspaceId:string}>{
 if(typeof raw!=="string"||raw.length!==73)return deny();
 const parts=raw.split(".");
 if(parts.length!==2)return deny();
 try{return Object.freeze({sessionId:uuid(parts[0],"session"),workspaceId:uuid(parts[1],"workspace")});}
 catch{return deny();}
}
export const READINESS_TARGET_SQL=`SELECT current_database() db,host(inet_server_addr()) address,inet_server_port() port,
 current_user role,session_user login,current_setting('server_version_num')::int version,
 current_setting('transaction_read_only') read_only,
 pg_get_userbyid(d.datdba) owner,r.rolsuper,r.rolcreaterole,r.rolbypassrls,
 EXISTS(SELECT 1 FROM aclexplode(coalesce(d.datacl,acldefault('d',d.datdba))) a WHERE a.grantee<>d.datdba) unsafe_db_acl
 FROM pg_database d JOIN pg_roles r ON r.rolname=current_user WHERE d.datname=current_database()`;
/** Same canonical token digest as authentication; no raw token leaves the process.
 * Only synthetic test identities are admitted. No user profile or domain data is returned. */
export const READINESS_BINDING_SQL=`SELECT s.id::text session_id,u.id::text user_id,w.id::text workspace_id,wm.role::text role
 FROM public.user_sessions s
 JOIN public.users u ON u.id=s.user_id
 JOIN public.workspace_members wm ON wm.user_id=u.id
 JOIN public.workspaces w ON w.id=wm.workspace_id
 WHERE s.token_hash=$1 AND s.id=$2::uuid AND w.id=$3::uuid
 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
 AND u.status='active' AND wm.status='active' AND w.status='active'
 AND wm.role IN ('owner','admin')
 AND u.email=u.id::text||'@aio13a.invalid' AND w.slug='aio13a-'||w.id::text
 LIMIT 2`;
async function assertTarget(c:AiContextClient,target:string){
 const rows=(await c.query(READINESS_TARGET_SQL)).rows,r=rows[0];
 if(rows.length!==1||!r||r.db!==target||r.address!=="127.0.0.1"||r.port!==5432||
 r.role!=="opossum_dev_user"||r.login!==r.role||r.owner!==r.role||
 !Number.isInteger(r.version)||r.version<160000||r.version>=170000||r.read_only!=="on"||
 r.rolsuper!==false||r.rolcreaterole!==false||r.rolbypassrls!==false||r.unsafe_db_acl!==false)return unavailable();
}
async function binding(c:AiContextClient,digest:string,selection:ReturnType<typeof parseExplicitSelection>){
 const rows=(await c.query(READINESS_BINDING_SQL,[digest,selection.sessionId,selection.workspaceId])).rows;
 if(rows.length!==1)return deny();
 try{
  const r=record(rows[0],"binding",["session_id","user_id","workspace_id","role"]);
  const sessionId=uuid(r.session_id,"session"),userId=uuid(r.user_id,"user"),workspaceId=uuid(r.workspace_id,"workspace");
  if(sessionId!==selection.sessionId||workspaceId!==selection.workspaceId||(r.role!=="owner"&&r.role!=="admin"))return deny();
  return Object.freeze({sessionId,userId,workspaceId,role:r.role});
 }catch{return deny();}
}
/** Result describes a current, read-only inspection, not a capability, approval or authorization token.
 * Future execution must revalidate independently in its own transaction. */
export async function readActivationReadiness(deps:ReadinessDependencies):Promise<ActivationReadiness>{
 if(!DISPOSABLE_PATTERN.test(deps.target))return unavailable();
 const cookie=await deps.getCookie();
 if(typeof cookie!=="string"||! /^[A-Za-z0-9_-]{43}$/.test(cookie))throw new AiContextError("unauthenticated");
 const chosen=parseExplicitSelection(await deps.getSelection()),digest=hashSessionToken(cookie);
 return withContextReadOnly(deps.pool,async c=>{
  await assertTarget(c,deps.target);
  const initial=await binding(c,digest,chosen);
  const current=await binding(c,digest,chosen);
  if(JSON.stringify(initial)!==JSON.stringify(current))return deny();
  await assertTarget(c,deps.target);
  return ACTIVATION_READINESS;
 });
}
