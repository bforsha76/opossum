import { NextRequest, NextResponse } from "next/server";
import { getSessionCookie } from "@/lib/auth/sessionCookies";
import { validateSession } from "@/lib/auth/sessionService";
import { requireTransactionAccess, TransactionAccessError } from "@/lib/authorization/transactionAccess";
import { hasConfiguredRequestOrigin } from "@/lib/localRequestOrigin";
import { withTransaction } from "@/lib/database";
import { DrawingError, readCommand, readQuery, readDrawingRegister, appendDrawing } from "@/lib/engineering/drawingRegister";

const readers=["owner","admin","manager","member","viewer"] as const;
const editors=["owner","admin"] as const;
const headers={"Cache-Control":"private, no-store"};
function json(body:object,status=200) { return NextResponse.json(body,{status,headers}); }
function fail(e:unknown) {
  if (e instanceof DrawingError || e instanceof TransactionAccessError) return json({error:e.message},e.status);
  const code=(e as {code?:string}|null)?.code;
  if (["23505","40001","55000","40P01","55P03"].includes(code??""))
    return json({error:"Drawing or project changed. Refresh before retrying."},409);
  if (code==="42501") return json({error:"Drawing operation is no longer authorized."},403);
  if (["23514","22P02","22001","22003"].includes(code??""))
    return json({error:"Invalid drawing metadata or version."},400);
  if (code==="42P01") return json({error:"Drawing register is not enabled on this database."},503);
  console.error("Engineering drawing request failed.");
  return json({error:"Unable to access engineering drawings."},500);
}

async function readBody(request:NextRequest):Promise<unknown> {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase()!=="application/json")
    throw new DrawingError("Send application/json.",415);
  const length=request.headers.get("content-length");
  if (length!==null && (!/^\d+$/.test(length) || Number(length)>16384))
    throw new DrawingError("Drawing request too large.",413);
  const reader=request.body?.getReader();
  if(!reader)throw new DrawingError("Missing drawing request.");
  const decoder=new TextDecoder("utf-8",{fatal:true});
  let text="",size=0;
  try {
    for (;;) {
      const part=await reader.read();
      if(part.done)break;
      size+=part.value.byteLength;
      if(size>16384){await reader.cancel();throw new DrawingError("Drawing request too large.",413);}
      text+=decoder.decode(part.value,{stream:true});
    }
    text+=decoder.decode();
    return JSON.parse(text);
  } catch(e) {
    if(e instanceof DrawingError)throw e;
    throw new DrawingError("Invalid JSON request.");
  } finally{reader.releaseLock();}
}

export async function GET(request:NextRequest) {
  try {
    const token=await getSessionCookie(),session=token?await validateSession(token):null;
    if(!session)return json({error:"Authentication required."},401);
    const query=readQuery(request.nextUrl.searchParams);
    const result=await withTransaction(async c=>{
      await requireTransactionAccess(c,{workspaceId:query.workspaceId,userId:session.user.id,sessionId:session.id,allowedRoles:readers});
      return readDrawingRegister(c,query,session.user.id,session.id);
    });
    return json(result);
  } catch(e){return fail(e);}
}
export async function POST(request:NextRequest) {
  try {
    if(!hasConfiguredRequestOrigin(request.headers.get("origin")))return json({error:"Invalid request origin."},403);
    const token=await getSessionCookie(),session=token?await validateSession(token):null;
    if(!session)return json({error:"Authentication required."},401);
    const command=readCommand(await readBody(request));
    const result=await withTransaction(async c=>{
      await requireTransactionAccess(c,{workspaceId:command.workspaceId,userId:session.user.id,sessionId:session.id,allowedRoles:editors});
      return appendDrawing(c,command,session.user.id,session.id);
    });
    return json(result,result.replayed?200:201);
  } catch(e){return fail(e);}
}
