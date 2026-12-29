import "server-only";
import {Client} from "pg";
import {integratedTarget} from "./target";
import type {Env,Lane,Target} from "./target";
import {IntegratedError,unavailable} from "./contracts";

export type QueryClient={query:(sql:string,args?:unknown[])=>Promise<{rows:Record<string,unknown>[]}>;end:()=>Promise<void>};
export type Connect=(t:Target)=>Promise<QueryClient>;
export const IDENTITY_SQL=`SELECT current_database() db,host(inet_server_addr()) host,inet_server_port() port,
 current_user role,session_user login,current_setting('server_version_num')::int version,
 pg_get_userbyid(d.datdba) owner,r.rolcanlogin,r.rolinherit,r.rolsuper,r.rolcreaterole,r.rolcreatedb,r.rolreplication,r.rolbypassrls,
 EXISTS(SELECT 1 FROM pg_auth_members m WHERE m.member=r.oid OR m.roleid=r.oid) memberships,
 has_schema_privilege(current_user,'public','USAGE') public_usage,
 has_schema_privilege(current_user,'ai_runtime','CREATE') runtime_create,
 has_database_privilege(current_user,current_database(),'TEMP') can_temp
 FROM pg_database d JOIN pg_roles r ON r.rolname=session_user WHERE d.datname=current_database()`;
export function assertIdentity(rows:Record<string,unknown>[],target:Target){
 const r=rows[0];
 if(rows.length!==1||!r||r.db!==target.database||r.host!=="127.0.0.1"||r.port!==5432||
  r.role!==target.role||r.login!==target.role||r.owner!=="opossum_dev_user"||typeof r.version!=="number"||
  !Number.isInteger(r.version)||r.version<160000||r.version>=170000||r.rolcanlogin!==true||
  !["rolinherit","rolsuper","rolcreaterole","rolcreatedb","rolreplication","rolbypassrls","memberships","public_usage","runtime_create","can_temp"].every(k=>r[k]===false))return unavailable();
}
export async function openClient(t:Target):Promise<QueryClient>{
 // Explicit host/user/password/database fields, with no inherited PG* target.
 const u=new URL(t.url);
 const client=new Client({host:"127.0.0.1",port:5432,database:t.database,user:t.role,password:u.password,ssl:false,
  application_name:"opossum_aio13d_fixture",connectionTimeoutMillis:5000,statement_timeout:15000,lock_timeout:5000});
 client.on("error",()=>{/* No credential or connection details in public output. */});
 try{await client.connect();}catch{await client.end().catch(()=>{});throw new IntegratedError("unavailable");}
 return {query:(sql,args)=>client.query(sql,args),end:()=>client.end()};
}
export function mapDbError(e:unknown):IntegratedError{
 if(e instanceof IntegratedError)return e;
 const c=e&&typeof e==="object"&&"code" in e?e.code:null;
 return new IntegratedError(c==="42501"?"denied":c==="23505"?"conflict":c==="23514"?"constraint_denied":"unavailable");
}
export async function withIntegratedClient<T>(env:Env,lane:Lane,fn:(c:QueryClient,t:Target)=>Promise<T>,connect:Connect=openClient):Promise<T>{
 const target=integratedTarget(env,lane);if(!target)return unavailable();
 let c:QueryClient|undefined;
 try{
  c=await connect(target);assertIdentity((await c.query(IDENTITY_SQL)).rows,target);
  return await fn(c,target);
 }catch(e){throw mapDbError(e);}
 finally{if(c)await c.end().catch(()=>{});}
}
export async function scalar(c:QueryClient,sql:string,args:unknown[]=[]):Promise<unknown>{
 const rows=(await c.query(sql,args)).rows;
 if(rows.length!==1||Object.keys(rows[0]).length!==1||!Object.hasOwn(rows[0],"result"))return unavailable();
 return rows[0].result;
}
