import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { getSessionCookie } from "@/lib/auth/sessionCookies";
import { validateSession } from "@/lib/auth/sessionService";
import { hasConfiguredRequestOrigin } from "@/lib/localRequestOrigin";
import { TransactionAccessError } from "@/lib/authorization/transactionAccess";
import { IMPORT_LIMITS, ImportError, importErrorBody } from "@/lib/engineering/importContract";
import type { ImportStatus } from "@/lib/engineering/importContract";
import { parseImportJson, readImportUuid } from "@/lib/engineering/importCommand";
import { appendImportCommand } from "@/lib/engineering/importWrite";
import { readImportRegister } from "@/lib/engineering/importRegister";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const responseHeaders = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const allowed = { ...responseHeaders, Allow: "GET, POST" };
const statuses: readonly ImportStatus[] = [400,401,403,404,409,413,415,500,503];
function json(body: object, status = 200) {
  return NextResponse.json(body,{status,headers:responseHeaders});
}
function reject(status:ImportStatus) { return json(importErrorBody(status),status); }
function fail(error:unknown) {
  if(error instanceof ImportError && statuses.includes(error.status))return reject(error.status);
  if(error instanceof TransactionAccessError && (error.status===401||error.status===403))return reject(error.status);
  // The services already sanitize DB errors. This also covers availability
  // failures from the existing authentication lookup before service entry.
  const code=error&&typeof error==="object"?(error as {code?:unknown}).code:undefined;
  if(typeof code==="string"&&(/^08[0-9A-Z]{3}$/.test(code)||
    ["42P01","42703","42883","55P03","57014","57P01","57P02","57P03","53300",
     "ECONNREFUSED","ECONNRESET","ETIMEDOUT","EPIPE","ENOTFOUND"].includes(code)))return reject(503);
  // Never return or log token, request body, SQL detail, stack or raw error.
  return reject(500);
}
async function authenticatedIdentity():Promise<{userId:string;sessionId:string}|null> {
  const token=await getSessionCookie();
  if(!token)return null;
  const session=await validateSession(token);
  if(!session||session.user?.status!=="active")return null;
  try {
    const userId=readImportUuid(session.user.id),sessionId=readImportUuid(session.id);
    if(userId!==readImportUuid(session.userId))return null;
    return {userId,sessionId};
  }catch{return null;}
}
// Explicit deployment gate; no environment file is changed by this phase.
// The isolated HTTP regression may enable it only in its own server process.
function enabled():boolean { return process.env.OPOSSUM_ENGINEERING_IMPORTS_ENABLED==="true"; }

async function readBody(request:NextRequest) {
  const media=request.headers.get("content-type")?.split(";").map(v=>v.trim().toLowerCase());
  if(!media||media[0]!=="application/json"||media.length>2||
    media.slice(1).some(v=>!/^charset\s*=\s*(?:utf-8|"utf-8")$/.test(v)))throw new ImportError(415);
  const encoding=request.headers.get("content-encoding");
  if(encoding!==null&&encoding.trim().toLowerCase()!=="identity")throw new ImportError(415);
  const declared=request.headers.get("content-length");
  if(declared!==null){
    if(!/^[0-9]+$/.test(declared)||/[^0-9]/.test(declared))throw new ImportError(400);
    if(Number(declared)>IMPORT_LIMITS.bodyBytes)throw new ImportError(413);
  }
  if(!request.body)throw new ImportError(400);
  let reader:ReadableStreamDefaultReader<Uint8Array>;
  try{reader=request.body.getReader();}catch{throw new ImportError(400);}
  // ignoreBOM=true preserves a BOM in the decoded text; strict JSON parser
  // rejects it instead of silently normalizing a different incoming document.
  const decoder=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true});
  let size=0,body="";
  try{
    for(;;){
      const part=await reader.read();
      if(part.done)break;
      size+=part.value.byteLength;
      if(size>IMPORT_LIMITS.bodyBytes)throw new ImportError(413);
      body+=decoder.decode(part.value,{stream:true});
    }
    if(declared!==null&&size!==Number(declared))throw new ImportError(400);
    body+=decoder.decode();
    return parseImportJson(body);
  }catch(error){
    // Do not continue reading or await cancellation of a potentially tee'd stream.
    void reader.cancel().catch(()=>{});
    if(error instanceof ImportError)throw error;
    throw new ImportError(400);
  }finally{reader.releaseLock();}
}

export async function GET(request:NextRequest) {
  try{
    const identity=await authenticatedIdentity();
    if(!identity)return reject(401);
    if(!enabled())return reject(503);
    // Raw serialized search size before service's strict decoded query validation.
    const search=request.nextUrl.search;
    if(Buffer.byteLength(search.startsWith("?")?search.slice(1):search,"utf8")>IMPORT_LIMITS.queryBytes)return reject(413);
    return json(await readImportRegister(request.nextUrl.searchParams,identity.userId,identity.sessionId));
  }catch(error){return fail(error);}
}
export async function POST(request:NextRequest) {
  try{
    // Only the configured app origin. No localhost aliases, forwarded-host
    // fallback, bearer credentials or permissive CORS.
    if(!hasConfiguredRequestOrigin(request.headers.get("origin")))return reject(403);
    const identity=await authenticatedIdentity();
    if(!identity)return reject(401);
    if(!enabled())return reject(503);
    if(request.nextUrl.search)return reject(400);
    const command=await readBody(request);
    const result=await appendImportCommand(command,identity.userId,identity.sessionId);
    return json(result,result.replayed?200:201);
  }catch(error){return fail(error);}
}

// Explicit unsupported methods avoid automatic HEAD invoking a GET and
// automatic OPTIONS advertising permissive preflight behavior.
function methodNotAllowed() {
  return NextResponse.json({error:"Method not allowed."},{status:405,headers:allowed});
}
export function HEAD() {return new NextResponse(null,{status:405,headers:allowed});}
export function OPTIONS() {return methodNotAllowed();}
export function PUT() {return methodNotAllowed();}
export function PATCH() {return methodNotAllowed();}
export function DELETE() {return methodNotAllowed();}
