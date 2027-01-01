import "server-only";
import {NextRequest,NextResponse} from "next/server";
import {db} from "@/lib/db";
import {getSessionCookie} from "@/lib/auth/sessionCookies";
import {hashSessionToken} from "@/lib/auth/session";
import {boundWorkspaceId} from "@/lib/authorization/workspaceSelection";
import {hasLocalRequestOrigin} from "@/lib/localRequestOrigin";
import {authorizedFinancialPlanning} from "@/lib/finance/readContext";
import {handleFinancialPlanning,headers,reject,ALLOW} from "@/lib/finance/financialPlanningEndpoint";

export const dynamic="force-dynamic";
export const runtime="nodejs";
async function run(request:NextRequest,method:"GET"|"POST"){
 const origin=request.headers.get("origin");
 const result=await handleFinancialPlanning({
  method,params:request.nextUrl.searchParams,origin,fetchSite:request.headers.get("sec-fetch-site"),
  originAllowed:origin!==null&&hasLocalRequestOrigin(request,origin),
  contentType:request.headers.get("content-type"),contentLength:request.headers.get("content-length"),
  contentEncoding:request.headers.get("content-encoding"),body:request.body
 },{
  getToken:getSessionCookie,hashToken:hashSessionToken,
  load:(hash,workspaceId,projectId,req)=>authorizedFinancialPlanning({connect:()=>db.connect(),boundWorkspaceId},hash,workspaceId,projectId,req)
 });
 return NextResponse.json(result.body,{status:result.status,headers});
}
export async function GET(request:NextRequest){return run(request,"GET")}
export async function POST(request:NextRequest){return run(request,"POST")}
function rejectMethod(){
 const r=reject(405,"METHOD_NOT_ALLOWED","Only read-only planning and scenario calculations are supported.");
 return NextResponse.json(r.body,{status:r.status,headers:{...headers,Allow:ALLOW}});
}
export async function HEAD(){return new NextResponse(null,{status:405,headers:{...headers,Allow:ALLOW}})}
export async function PUT(){return rejectMethod()}
export async function PATCH(){return rejectMethod()}
export async function DELETE(){return rejectMethod()}
export async function OPTIONS(){return rejectMethod()}
