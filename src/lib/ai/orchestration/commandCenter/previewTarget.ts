/** Pure database-target validation, shared by the server gate and the application pool.
 * Never emits or returns credentials. This is not authentication. */
export const DISPOSABLE_MODE="aio11d-command-center";
export const DISPOSABLE_PATTERN=/^opossum_aio11d_db_[0-9a-f]{12}$/;
export const DISPOSABLE_ORIGIN="http://127.0.0.1:3018";
export const ISOLATED_DATABASE="opossum_dev_migration_test";
export type PreviewEnvironment=Readonly<{NODE_ENV?:string;OPOSSUM_AI_COMMAND_CENTER_PREVIEW?:string;DATABASE_URL?:string;APP_URL?:string;OPOSSUM_TEST_MODE?:string;OPOSSUM_AIO11D_DISPOSABLE_DB?:string}>;
function localTarget(env:PreviewEnvironment):string|null{
 if(env.NODE_ENV!=="development"||!env.DATABASE_URL||!env.APP_URL)return null;
 try{
  const db=new URL(env.DATABASE_URL),app=new URL(env.APP_URL);
  if(!((db.protocol==="postgresql:"||db.protocol==="postgres:")&&db.hostname==="127.0.0.1"&&db.port==="5432"&&
   db.username==="opossum_dev_user"&&!db.search&&!db.hash&&app.protocol==="http:"&&
   (app.hostname==="127.0.0.1"||app.hostname==="localhost")&&!app.username&&!app.password&&app.pathname==="/"&&!app.search&&!app.hash))return null;
  return db.pathname.slice(1);
 }catch{return null;}
}
export function disposableCommandCenterTarget(env:PreviewEnvironment):string|null{
 if(env.OPOSSUM_TEST_MODE!==DISPOSABLE_MODE||env.APP_URL!==DISPOSABLE_ORIGIN)return null;
 const db=localTarget(env);
 return db!==null&&DISPOSABLE_PATTERN.test(db)&&env.OPOSSUM_AIO11D_DISPOSABLE_DB===db?db:null;
}
export function commandCenterPreviewTarget(env:PreviewEnvironment):string|null{
 if(env.OPOSSUM_AI_COMMAND_CENTER_PREVIEW!=="1")return null;
 if(env.OPOSSUM_TEST_MODE===DISPOSABLE_MODE)return disposableCommandCenterTarget(env);
 if(env.OPOSSUM_TEST_MODE!==undefined||env.OPOSSUM_AIO11D_DISPOSABLE_DB!==undefined)return null;
 return localTarget(env)===ISOLATED_DATABASE?ISOLATED_DATABASE:null;
}
