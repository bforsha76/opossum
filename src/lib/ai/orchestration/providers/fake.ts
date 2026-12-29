import type { AiModelRequest, AiModelResult } from "../contracts/core";
import { adapterFailure } from "../gateway/contracts";
import type { AiAdapterContext, AiProviderAdapter } from "../gateway/contracts";
import { metadataKey } from "../registry/metadata";

/** Deterministic fixture; no prompt echo, network, environment, files, model inference or tools. */
export function createFakeAiAdapter(providerId:string):AiProviderAdapter {
  const id=metadataKey(providerId,"providerId");
  return Object.freeze({
    providerId:id,execution:"offline_fixture" as const,
    async invoke(request:AiModelRequest,context:AiAdapterContext) {
      if(request.providerId!==id) return adapterFailure(request,"denied","confirmed_no_inflight");
      if(context.signal.aborted) return adapterFailure(request,"timeout","confirmed_no_inflight");
      const text=request.responseKind==="structured"?JSON.stringify({fixture:true,answer:"Synthetic offline response."}):"Synthetic offline response.";
      // These numbers describe the fixture only; they are not real tokenization or billable usage.
      const result:AiModelResult={outcome:"success",runId:request.runId,attemptId:request.attemptId,text,
        usage:{state:"estimated",inputTokens:Math.min(1,request.input.length),outputTokens:1}};
      return {disposition:"confirmed_no_inflight",result};
    }
  });
}
