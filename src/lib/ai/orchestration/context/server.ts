import "server-only";
import { getSessionCookie } from "../../../auth/sessionCookies";
import { validateSession } from "../../../auth/sessionService";
import { selectedWorkspaceId } from "../../../authorization/workspaceSelection";
import { searchIndustryFoundation } from "../../industryFoundation";
import { AiContextError } from "./contracts";
import type { AiContextPool } from "./postgres";
import { retrieveAiContext } from "./retrieval";
import type { AiDomainScopeResolver } from "./retrieval";

/** Server-only integration boundary; deliberately not wired into existing routes.
 * Auth/session metadata may follow existing application maintenance conventions;
 * the context SQL itself runs within its own enforced read-only transaction.
 */
export async function retrieveCurrentSessionAiContext(
  pool:AiContextPool,request:unknown,resolveAuthorizedScope:AiDomainScopeResolver
){
  const token=await getSessionCookie();
  if(!token) throw new AiContextError("unauthenticated");
  const session=await validateSession(token);
  if(!session) throw new AiContextError("unauthenticated");
  return retrieveAiContext(request,{
    pool,identity:{sessionId:session.id,userId:session.user.id},
    selectedWorkspace:client=>selectedWorkspaceId(session.user.id,session.id,client),
    resolveAuthorizedScope,
    searchIndustry:(query,limit)=>searchIndustryFoundation(query,{limit})
  });
}
