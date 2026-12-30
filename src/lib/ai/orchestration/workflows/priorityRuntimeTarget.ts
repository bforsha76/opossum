// Pure fail-closed configuration. No primary/retained DB is a valid target.
type Env=Readonly<Record<string,string|undefined>>;
export function runtimeTarget(env:Env,kind:"app"|"worker"){
 if(env.OPOSSUM_AI_PRIORITY_RUNTIME!=="1"||env.NODE_ENV!=="production"&&env.NODE_ENV!=="development")return null;
 if(["OPOSSUM_AI_ACTIVATION_READINESS","OPOSSUM_AI_COMMAND_CENTER_PREVIEW","OPOSSUM_AI_INTEGRATED_EXECUTION","OPOSSUM_AI_PRIMARY_PILOT"].some(k=>![undefined,"","0","false"].includes(env[k])))return null;
 if(Object.keys(env).some(k=>/^(OPOSSUM_AI_PILOT_.*SECRET|OPOSSUM_TEST_MODE|OPOSSUM_AIO(?:11D|13D)_.*)$/.test(k)&&!!env[k]))return null;
 const key=kind==="app"?"OPOSSUM_AI_PRIORITY_APP_SECRET":"OPOSSUM_AI_PRIORITY_WORKER_SECRET",other=kind==="app"?"OPOSSUM_AI_PRIORITY_WORKER_SECRET":"OPOSSUM_AI_PRIORITY_APP_SECRET";
 if(!/^[a-f0-9]{64}$/.test(env[key]??"")||env[other]||! /^[1-9][0-9]{0,9}$/.test(env.OPOSSUM_AI_PRIORITY_DB_OID??"")||Number(env.OPOSSUM_AI_PRIORITY_DB_OID)>4294967295)return null;
 try{
  const u=new URL(env.DATABASE_URL??""),a=new URL(env.APP_URL??"");
  const m=/^\/opossum_aio17c_db_([a-f0-9]{12})$/.exec(u.pathname);
  if(!m||!["postgres:","postgresql:"].includes(u.protocol)||!["127.0.0.1","localhost"].includes(u.hostname)||(u.port||"5432")!=="5432"||
   decodeURIComponent(u.username)!=="opossum_dev_user"||!u.password||u.search||u.hash||
   a.protocol!=="http:"||a.hostname!=="127.0.0.1"||a.port!=="3018"||a.username||a.password||a.pathname!=="/"||a.search||a.hash)return null;
  return Object.freeze({host:"127.0.0.1",port:5432,database:u.pathname.slice(1),oid:env.OPOSSUM_AI_PRIORITY_DB_OID as string,user:"opossum_aio17c_"+kind+"_"+m[1],password:env[key] as string,ssl:false,connectionTimeoutMillis:3000,statement_timeout:8000,query_timeout:10000,lock_timeout:2000,application_name:"opossum_aio17c_"+kind});
 }catch{return null;}
}
export const runtimeIdentitySQL="SELECT current_database() db,current_user role,session_user login,host(inet_server_addr()) host,inet_server_port() port,current_setting('server_version_num')::int version,(SELECT oid::text FROM pg_database WHERE datname=current_database()) oid,rolcanlogin AND NOT (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication OR rolinherit) AND NOT EXISTS(SELECT 1 FROM pg_auth_members m WHERE m.member=r.oid OR m.roleid=r.oid) restricted FROM pg_roles r WHERE rolname=current_user";
export function identityMatches(rows:unknown[],target:{database:string;user:string;oid:string}){
 if(rows.length!==1||!rows[0]||typeof rows[0]!=="object")return false;
 const r=rows[0] as Record<string,unknown>;
 return r.db===target.database&&r.oid===target.oid&&r.role===target.user&&r.login===target.user&&r.host==="127.0.0.1"&&r.port===5432&&r.restricted===true&&typeof r.version==="number"&&r.version>=160000&&r.version<170000;
}
