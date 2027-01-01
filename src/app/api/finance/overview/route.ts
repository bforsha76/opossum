import "server-only";
import {NextRequest,NextResponse} from "next/server";
import {db} from "@/lib/db";
import {getSessionCookie} from "@/lib/auth/sessionCookies";
import {hashSessionToken} from "@/lib/auth/session";
import {boundWorkspaceId} from "@/lib/authorization/workspaceSelection";
import {hasLocalRequestOrigin} from "@/lib/localRequestOrigin";
import {authorizedOverview} from "@/lib/finance/readContext";
import {handleOverview,headers,errorReply} from "@/lib/finance/endpoint";

export const dynamic="force-dynamic";
export const runtime="nodejs";
export async function GET(request:NextRequest){
 const origin=request.headers.get("origin");
 const result=await handleOverview({
   params:request.nextUrl.searchParams,origin,fetchSite:request.headers.get("sec-fetch-site"),
   originAllowed:origin!==null&&hasLocalRequestOrigin(request,origin)
 },{
   getToken:getSessionCookie,hashToken:hashSessionToken,
   load:(hash,workspaceId)=>authorizedOverview({connect:()=>db.connect(),boundWorkspaceId},hash,workspaceId)
 });
 return NextResponse.json(result.body,{status:result.status,headers});
}
function rejectMethod(){
 const result=errorReply(405,"METHOD_NOT_ALLOWED","Finance overview is read-only.");
 return NextResponse.json(result.body,{status:405,headers:{...headers,Allow:"GET"}});
}
export async function HEAD(){return new NextResponse(null,{status:405,headers:{...headers,Allow:"GET"}})}
export async function POST(){return rejectMethod()}
export async function PUT(){return rejectMethod()}
export async function PATCH(){return rejectMethod()}
export async function DELETE(){return rejectMethod()}
export async function OPTIONS(){return rejectMethod()}
