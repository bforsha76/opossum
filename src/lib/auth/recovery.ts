import {createHash,createHmac,randomBytes} from "node:crypto";
import type {PoolClient} from "pg";
import {db} from "@/lib/db";
import {hashPassword} from "@/lib/auth/password";

const digest=(value:string)=>createHash("sha256").update(value).digest("hex");
function binding(row:{email:string,password_hash:string}){
  return digest(JSON.stringify([row.email,row.password_hash]));
}
async function transaction<T>(fn:(client:PoolClient)=>Promise<T>) {
  const client=await db.connect();
  try {
    await client.query("BEGIN");
    const result=await fn(client);
    await client.query("COMMIT");
    return result;
  }catch(error){
    await client.query("ROLLBACK").catch(()=>{});
    throw error;
  }finally{client.release();}
}
async function allow(client:PoolClient,key:string,maximum:number) {
  const result=await client.query(
    `INSERT INTO public.password_recovery_limits AS l(bucket,attempts,until_at)
     VALUES ($1,1,clock_timestamp()+interval '15 minutes')
     ON CONFLICT (bucket) DO UPDATE SET attempts=l.attempts+1
     WHERE l.attempts < $2 RETURNING attempts`,[key,maximum]);
  return result.rowCount===1;
}
export async function issue(email:string,secret:string){
  const key=createHmac("sha256",secret).update("reset:"+email).digest("hex");
  return transaction(async c=>{
    await c.query("DELETE FROM public.password_recovery_limits WHERE until_at<=clock_timestamp()");
    await c.query("DELETE FROM public.password_recovery_tokens WHERE expires_at<=clock_timestamp()");
    if(!await allow(c,"all",120)||!await allow(c,key,3))return null;
    const user=await c.query(
      `SELECT u.id,u.email,p.password_hash FROM public.users u
       JOIN public.user_credentials p ON p.user_id=u.id
       WHERE lower(u.email)=$1 AND u.status='active' AND u.email_verified_at IS NOT NULL`,[email]);
    if(user.rowCount!==1)return null;
    const row=user.rows[0];
    const token=randomBytes(32).toString("hex");
    await c.query(`INSERT INTO public.password_recovery_tokens(digest,user_id,binding,expires_at)
      VALUES ($1,$2,$3,clock_timestamp()+interval '15 minutes')`,
      [digest(token),row.id,binding(row)]);
    return {token,email:row.email as string};
  });
}
export async function redeem(token:string,password:string){
  const key=digest(token);
  const found=await db.query("SELECT user_id FROM public.password_recovery_tokens WHERE digest=$1 AND expires_at>clock_timestamp()",[key]);
  if(found.rowCount!==1)return false;
  const id=found.rows[0].user_id;
  return transaction(async c=>{
    const user=await c.query(
      `SELECT u.email,p.password_hash FROM public.users u JOIN public.user_credentials p ON p.user_id=u.id
       WHERE u.id=$1 AND u.status='active' AND u.email_verified_at IS NOT NULL FOR UPDATE OF u,p`,[id]);
    if(user.rowCount!==1)return false;
    const valid=await c.query(`SELECT 1 FROM public.password_recovery_tokens
      WHERE digest=$1 AND user_id=$2 AND binding=$3 AND expires_at>clock_timestamp() FOR UPDATE`,
      [key,id,binding(user.rows[0])]);
    if(valid.rowCount!==1)return false;
    const hash=await hashPassword(password);
    const updated=await c.query("UPDATE public.user_credentials SET password_hash=$1 WHERE user_id=$2",[hash,id]);
    if(updated.rowCount!==1)throw Error("Credential update failed");
    await c.query("UPDATE public.user_sessions SET revoked_at=clock_timestamp() WHERE user_id=$1 AND revoked_at IS NULL",[id]);
    await c.query("DELETE FROM public.password_recovery_tokens WHERE user_id=$1",[id]);
    return true;
  });
}
