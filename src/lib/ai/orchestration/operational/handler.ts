import "server-only";
import {AiContextError} from "../context/contracts";
import {OPERATIONAL_READINESS} from "./contracts";
import type {OperationalReadiness} from "./contracts";

const headers = {"Cache-Control":"private, no-store, max-age=0","X-Content-Type-Options":"nosniff","Vary":"Origin, Cookie"};
function error(status: number, code: string) { return Response.json({version:1,error:{code}}, {status,headers}); }
type Dependencies = Readonly<{
  enabled: () => boolean;
  originAllowed: (origin: string | null) => boolean;
  check: () => Promise<OperationalReadiness>;
}>;
async function empty(request: Request): Promise<boolean> {
  if (!request.body) return true;
  const reader = request.body.getReader();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const part = await Promise.race([reader.read(), new Promise<null>(resolve => { timer=setTimeout(()=>resolve(null),2000); })]);
    return part !== null && part.done === true;
  } finally {
    if (timer) clearTimeout(timer);
    void reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
}
export async function handleOperationalReadiness(request: Request, deps: Dependencies): Promise<Response> {
  try {
    if (!deps.enabled()) return error(404,"disabled");
    if (request.method !== "POST") return error(405,"method_not_allowed");
    if (!deps.originAllowed(request.headers.get("origin"))) return error(403,"origin_denied");
    const url = new URL(request.url);
    if (url.search || url.hash ||
      (request.headers.has("content-length") && request.headers.get("content-length") !== "0") ||
      ["content-type","content-encoding","transfer-encoding"].some(h=>request.headers.has(h)) || !await empty(request))
      return error(400,"invalid_request");
    const result = await deps.check();
    if (result !== OPERATIONAL_READINESS) return error(503,"unavailable");
    return Response.json(result,{status:200,headers});
  } catch (e) {
    if (e instanceof AiContextError && e.code === "unauthenticated") return error(401,"unauthenticated");
    if (e instanceof AiContextError && e.code === "denied") return error(403,"denied");
    return error(503,"unavailable");
  }
}
