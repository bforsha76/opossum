import "server-only";

export const INTEGRATED_ORIGIN="http://127.0.0.1:3018";
export const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export type Lane="application"|"worker";
export type Target=Readonly<{database:string;role:string;url:string;period:string|null;lane:Lane}>;
export type Env=Readonly<Record<string,string|undefined>>;
/** Only the new, explicitly opted-in fixture lane. No ordinary DB URL, no
 * credential fallback, no remote host, primary, retained or production DB. */
export function integratedTarget(env:Env,lane:Lane):Target|null{
 if(env.NODE_ENV!=="development"||env.OPOSSUM_AI_INTEGRATED_EXECUTION!=="1"||
  env.OPOSSUM_TEST_MODE!=="aio13d-integrated-fixture"||env.APP_URL!==INTEGRATED_ORIGIN||
  env.DATABASE_URL!==undefined)return null;
 const db=env.OPOSSUM_AIO13D_DISPOSABLE_DB;
 if(!db||!/^opossum_aio13b_db_[0-9a-f]{12}$/.test(db))return null;
 const value=lane==="application"?env.OPOSSUM_AIO13D_APP_DATABASE_URL:env.OPOSSUM_AIO13D_WORKER_DATABASE_URL;
 const other=lane==="application"?env.OPOSSUM_AIO13D_WORKER_DATABASE_URL:env.OPOSSUM_AIO13D_APP_DATABASE_URL;
 if(!value||other!==undefined)return null;
 const suffix=db.slice(-12),prefix="opossum_aio13b_"+suffix+"_";
 const period=env.OPOSSUM_AIO13D_PERIOD;
 if(lane==="application"?(!period||!UUID.test(period)):period!==undefined)return null;
 try{
  const u=new URL(value),role=decodeURIComponent(u.username),password=decodeURIComponent(u.password);
  if(u.protocol!=="postgresql:"||u.hostname!=="127.0.0.1"||u.port!=="5432"||u.pathname!=="/"+db||u.search||u.hash||
   !/^[0-9a-f]{64}$/.test(password)||!role.startsWith(prefix)|| !(lane==="application"?["a","b"]:["w","v","x","e"]).includes(role.slice(prefix.length)))return null;
  // Reconstruct so no alternate parsing or hidden options reach pg.
  const canonical="postgresql://"+role+":"+password+"@127.0.0.1:5432/"+db;
  if(value!==canonical)return null;
  return Object.freeze({database:db,role,url:canonical,period:period??null,lane});
 }catch{return null;}
}
