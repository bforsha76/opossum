import { NextRequest,NextResponse } from "next/server";
import { getSessionCookie } from "@/lib/auth/sessionCookies";
import { validateSession } from "@/lib/auth/sessionService";
import { requireTransactionAccess,TransactionAccessError } from "@/lib/authorization/transactionAccess";
import { withTransaction } from "@/lib/database";
import { hasLocalRequestOrigin } from "@/lib/localRequestOrigin";
import { marketReaders,marketRoles,validId } from "@/lib/market/model";
import { loadMarket,marketMutation,MarketError } from "@/lib/market/store";
const reply=(data:object,status=200)=>NextResponse.json(data,{status,headers:{"Cache-Control":"no-store"}});
async function handle(req:NextRequest,write:boolean){
 try{
  const token=await getSessionCookie(),session=token?await validateSession(token):null;
  if(!session)return reply({error:"Sign in to view Market."},401);
  if(write&&(!hasLocalRequestOrigin(req,req.headers.get("origin"))||!req.headers.get("content-type")?.startsWith("application/json")))return reply({error:"Invalid request origin or content type."},403);
  const body=write?await req.json().catch(()=>null):{workspaceId:req.nextUrl.searchParams.get("workspaceId")};
  if(!body||typeof body!=="object"||Array.isArray(body)||!validId(body.workspaceId))return reply({error:"Choose a valid workspace."},400);
  const workspaceId=body.workspaceId.toLowerCase();
  const data=await withTransaction(async client=>{
   await requireTransactionAccess(client,{workspaceId,userId:session.user.id,sessionId:session.id,allowedRoles:write?marketRoles:marketReaders});
   if(!write)return loadMarket(client,workspaceId);
   const role=(await client.query<{role:string}>("SELECT role FROM public.workspace_members WHERE workspace_id=$1 AND user_id=$2 AND status='active'",[workspaceId,session.user.id])).rows[0]?.role;
   if(!role)throw new MarketError(403,"Workspace access denied.");
   return marketMutation(client,workspaceId,session.user.id,role,body);
  });
  return reply({workspaceId,...data});
 }catch(e){
  if(e instanceof MarketError||e instanceof TransactionAccessError)return reply({error:e.message},e.status);
  const code=(e as {code?:string})?.code;
  if(code==="23503"||code==="23001")return reply({error:"This record has related business history and cannot be deleted or linked in this way. Archive it instead."},409);
  if(code==="23505")return reply({error:"This linked record already exists. Refresh before retrying."},409);
  console.error("OPSM Market request failed:",e instanceof Error?e.message:"Unknown error");
  return reply({error:"Market request failed. Check the server log and migration status."},500);
 }
}
export function GET(req:NextRequest){return handle(req,false);}
export function POST(req:NextRequest){return handle(req,true);}
