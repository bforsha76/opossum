import { Suspense } from "react";

import { requireCurrentWorkspace } from "@/lib/authorization/currentWorkspace";
import EstimatesClient from "./EstimatesClient";
import { db } from "@/lib/db";
import { validId } from "@/lib/market/model";
import { findMarketSeed } from "@/lib/market/store";

type Props={searchParams:Promise<{marketOpportunityId?:string|string[]}>};

async function ProtectedEstimates({searchParams}:Props) {
  const access = await requireCurrentWorkspace();
  const canManageEstimates = ["owner", "admin", "manager"].includes(access.role);

  const params=await searchParams;
  const marketRequested=params.marketOpportunityId!==undefined;
  const marketSeed=canManageEstimates&&validId(params.marketOpportunityId)?await findMarketSeed(db,access.workspaceId,params.marketOpportunityId):null;
  return (
    <EstimatesClient
      key={`${access.userId}:${access.workspaceId}:${access.role}:${marketSeed?.id??marketRequested}`}
      workspaceId={access.workspaceId}
      userId={access.userId}
      workspaceName={access.workspaceName}
      canManageEstimates={canManageEstimates}
      marketSeed={marketSeed}
      marketRequested={marketRequested}
    />
  );
}

export default function EstimatesPage(props:Props) {
  return (
    <Suspense
      fallback={
        <main className="flex min-h-screen items-center justify-center bg-[#071525] text-[#20A66A]">
          <p role="status" className="text-sm font-medium">Resolving Estimates workspace...</p>
        </main>
      }
    >
      <ProtectedEstimates {...props} />
    </Suspense>
  );
}
