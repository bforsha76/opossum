import "server-only";
import {cookies} from "next/headers";
import {db} from "../../../db";
import {getSessionCookie} from "../../../auth/sessionCookies";
import {WORKSPACE_COOKIE} from "../../../authorization/workspaceSelection";
import {AiContextError} from "../context/contracts";
import {activationReadinessTarget} from "./target";
import {readActivationReadiness} from "./readiness";

export function inspectCurrentActivationReadiness(){
 const target=activationReadinessTarget(process.env);
 if(!target||db.options.connectionString!==process.env.DATABASE_URL)throw new AiContextError("unavailable");
 return readActivationReadiness({target,pool:db,getCookie:getSessionCookie,
  getSelection:async()=>(await cookies()).get(WORKSPACE_COOKIE)?.value??null});
}
