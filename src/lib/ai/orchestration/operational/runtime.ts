import "server-only";
import {cookies} from "next/headers";
import {db} from "../../../db";
import {getSessionCookie} from "../../../auth/sessionCookies";
import {WORKSPACE_COOKIE} from "../../../authorization/workspaceSelection";
import {AiContextError} from "../context/contracts";
import {operationalReadinessTarget} from "./target";
import {readOperationalReadiness} from "./readiness";

export function inspectCurrentOperationalReadiness() {
  if (!operationalReadinessTarget(process.env) || db.options.connectionString !== process.env.DATABASE_URL)
    throw new AiContextError("unavailable");
  return readOperationalReadiness({
    pool: db, getCookie: getSessionCookie,
    getSelection: async () => (await cookies()).get(WORKSPACE_COOKIE)?.value ?? null,
  });
}
