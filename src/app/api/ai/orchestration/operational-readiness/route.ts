import {hasConfiguredRequestOrigin} from "../../../../../lib/localRequestOrigin";
import {operationalReadinessTarget} from "../../../../../lib/ai/orchestration/operational/target";
import {handleOperationalReadiness} from "../../../../../lib/ai/orchestration/operational/handler";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(request: Request): Promise<Response> {
  return handleOperationalReadiness(request, {
    enabled: () => operationalReadinessTarget(process.env),
    originAllowed: hasConfiguredRequestOrigin,
    check: async () => {
      const {inspectCurrentOperationalReadiness} = await import("../../../../../lib/ai/orchestration/operational/runtime");
      return inspectCurrentOperationalReadiness();
    },
  });
}
