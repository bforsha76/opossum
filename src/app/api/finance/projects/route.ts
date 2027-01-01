import "server-only";
import {NextRequest,NextResponse} from "next/server";
import {db} from "@/lib/db";
import {getSessionCookie} from "@/lib/auth/sessionCookies";
import {hashSessionToken} from "@/lib/auth/session";
import {boundWorkspaceId} from "@/lib/authorization/workspaceSelection";
import {hasLocalRequestOrigin} from "@/lib/localRequestOrigin";
import {authorizedProjectRegister,authorizedProjectDetail} from "@/lib/finance/readContext";
import {handleProjectPerformance,headers,reject} from "@/lib/finance/projectPerformanceEndpoint";

export const dynamic="force-dynamic";
export const runtime="nodejs";
export async function GET(request:NextRequest){
 const origin=request.headers.get("origin");
 const result=await handleProjectPerformance("register",{
   params:request.nextUrl.searchParams,origin,fetchSite:request.headers.get("sec-fetch-site"),
   originAllowed:origin!==null&&hasLocalRequestOrigin(request,origin)
 },{
   getToken:getSessionCookie,hashToken:hashSessionToken,
   loadRegister:(hash,workspaceId,req)=>authorizedProjectRegister({connect:()=>db.connect(),boundWorkspaceId},hash,workspaceId,req),
   loadDetail:(hash,workspaceId,projectId)=>authorizedProjectDetail({connect:()=>db.connect(),boundWorkspaceId},hash,workspaceId,projectId)
 });
 return NextResponse.json(result.body,{status:result.status,headers});
}
function rejectMethod(){
 const result=reject(405,"METHOD_NOT_ALLOWED","Project Finance is read-only.");
 return NextResponse.json(result.body,{status:405,headers:{...headers,Allow:"GET"}});
}
export async function HEAD(){return new NextResponse(null,{status:405,headers:{...headers,Allow:"GET"}})}
export async function POST(){return rejectMethod()}
export async function PUT(){return rejectMethod()}
export async function PATCH(){return rejectMethod()}
export async function DELETE(){return rejectMethod()}
export async function OPTIONS(){return rejectMethod()}
