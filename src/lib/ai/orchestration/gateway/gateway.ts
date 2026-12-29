import type { AiErrorCategory, AiModelResult, AiTokenUsage } from "../contracts/core";
import type { AiRegistry } from "../registry/registry";
import { boundedList, choice, distinct, invalid, metadataKey, record, uuid } from "../registry/metadata";
import { parseAiRouteRequest, selectAiModel } from "../routing/route";
import type { AiRoutePlan } from "../routing/route";
import { AI_GATEWAY_MAX_ATTEMPT_MS, failureResult, parseAiAdapterResult, parseAiGatewayRequest } from "./contracts";
import type { AiAdapterDisposition, AiProviderAdapter } from "./contracts";

export interface AiGatewayExecutionInput {
  readonly registry:AiRegistry;
  readonly routeRequest:unknown;
  readonly policy:unknown;
  readonly expectedWorkspaceId:string;
  readonly request:unknown;
  readonly signal?:AbortSignal;
}
export type AiGatewayReason = "route_denied"|"route_unavailable"|"workspace_mismatch"|"request_mismatch"|
  "unsupported_capability"|"token_bound_mismatch"|"live_disabled"|"adapter_missing"|"deadline_exceeded"|
  "deadline_too_far"|"cancelled"|"adapter_exception"|"invalid_adapter_result"|"usage_limit_exceeded"|"adapter_result";
export interface AiGatewayOutcome {
  readonly version:1;
  readonly requestId:string;
  readonly route:AiRoutePlan|null;
  readonly disposition:AiAdapterDisposition|"not_dispatched";
  readonly reason:AiGatewayReason;
  readonly result:AiModelResult;
}
export interface AiGateway {
  readonly execute:(input:AiGatewayExecutionInput)=>Promise<AiGatewayOutcome>;
}

function normalizeAdapter(value:unknown):AiProviderAdapter {
  const o=record(value,"adapter",["providerId","execution","invoke"]);
  if(typeof o.invoke!=="function") invalid("adapter invoke");
  return Object.freeze({providerId:metadataKey(o.providerId,"providerId"),
    execution:choice(o.execution,["offline_fixture","live"],"adapter execution"),
    invoke:(o.invoke as AiProviderAdapter["invoke"]).bind(value)});
}

/** The injected adapter list is server/developer-owned, never accepted from a browser.
 * No live adapter can be dispatched in AIO.3. No retries, automatic fallback or persistence.
 */
export function createAiGateway(adapters:readonly AiProviderAdapter[]):AiGateway {
  const list=boundedList(adapters,"adapters",50).map(normalizeAdapter);
  distinct(list,a=>a.providerId,"adapter providerId");
  const providerMap=new Map(list.map(a=>[a.providerId,a]));
  return Object.freeze({async execute(input:AiGatewayExecutionInput):Promise<AiGatewayOutcome>{
    const envelope=parseAiGatewayRequest(input.request),request=envelope.modelRequest;
    const expected=uuid(input.expectedWorkspaceId,"expectedWorkspaceId");
    const routingRequest=parseAiRouteRequest(input.routeRequest);
    let route:AiRoutePlan|null=null;
    const finish=(disposition:AiGatewayOutcome["disposition"],reason:AiGatewayReason,result:AiModelResult):AiGatewayOutcome=>
      ({version:1,requestId:envelope.requestId,route,disposition,reason,result});
    const stop=(reason:AiGatewayReason,category:AiErrorCategory,disposition:AiGatewayOutcome["disposition"]="not_dispatched",
      usage:AiTokenUsage={state:"unknown"})=>finish(disposition,reason,failureResult(request,category,disposition,usage));
    if(envelope.workspaceId!==expected||routingRequest.workspaceId!==expected) return stop("workspace_mismatch","denied");
    if(envelope.requestId!==routingRequest.requestId||request.maxOutputTokens!==routingRequest.maxOutputTokens)
      return stop("request_mismatch","conflict");
    if(routingRequest.requiredCapabilities.some(c=>c!=="text"&&c!=="structured_output")||
        (request.responseKind==="structured"&&!routingRequest.requiredCapabilities.includes("structured_output")))
      return stop("unsupported_capability","denied");
    // Conservative fixture-only floor: require the trusted token upper estimate to be at least
    // UTF-8 byte length. This is NOT actual provider token counting and cannot authorize live egress.
    if(new TextEncoder().encode(request.input).length>routingRequest.inputTokenUpperBound)
      return stop("token_bound_mismatch","budget_exceeded");
    route=selectAiModel(input.registry,routingRequest,input.policy,expected);
    if(route.decision.outcome==="denied") return stop("route_denied","denied");
    if(route.decision.outcome!=="selected"||!route.selected) return stop("route_unavailable","unavailable");
    if(request.providerId!==route.selected.providerId||request.modelId!==route.selected.modelId)
      return stop("request_mismatch","conflict");
    const adapter=providerMap.get(request.providerId);
    if(!adapter) return stop("adapter_missing","unavailable");
    if(adapter.execution!=="offline_fixture") return stop("live_disabled","denied");
    if(input.signal?.aborted) return stop("cancelled","denied");
    const deadline=Date.parse(request.deadlineAt),timeoutMs=deadline-Date.now();
    if(timeoutMs<=0) return stop("deadline_exceeded","timeout");
    if(timeoutMs>AI_GATEWAY_MAX_ATTEMPT_MS) return stop("deadline_too_far","invalid_input");

    const controller=new AbortController();
    type StopReason="cancelled"|"deadline_exceeded";
    type RaceResult={kind:"stop";reason:StopReason}|{kind:"result";value:unknown}|{kind:"exception"};
    let dispatched=false,stopped:StopReason|undefined;
    let stopResolve:(value:RaceResult)=>void=()=>{};
    const stopPromise=new Promise<RaceResult>(resolve=>{stopResolve=resolve;});
    const abort=(reason:StopReason)=>{
      if(stopped) return;
      stopped=reason;controller.abort();stopResolve({kind:"stop",reason});
    };
    const onAbort=()=>abort("cancelled");
    const timer=setTimeout(()=>abort("deadline_exceeded"),timeoutMs);
    input.signal?.addEventListener("abort",onAbort,{once:true});
    // Re-check after registering the listener to avoid racing an already aborted signal.
    if(input.signal?.aborted) abort("cancelled");
    const dispatchPromise:Promise<RaceResult>=Promise.resolve().then(async():Promise<RaceResult>=>{
      if(stopped) return {kind:"stop",reason:stopped};
      if(Date.now()>=deadline) {abort("deadline_exceeded");return {kind:"stop",reason:"deadline_exceeded"};}
      dispatched=true;
      try{
        const value=await adapter.invoke(request,{signal:controller.signal,timeoutMs:Math.max(1,deadline-Date.now())});
        return {kind:"result",value};
      }catch{return {kind:"exception"};}
    });
    try{
      const settled=await Promise.race([stopPromise,dispatchPromise]);
      // A timer can be delayed by synchronous work; do not accept a late result as success.
      if(input.signal?.aborted) abort("cancelled");
      else if(Date.now()>=deadline) abort("deadline_exceeded");
      if(stopped||settled.kind==="stop"){
        const reason=stopped??(settled.kind==="stop"?settled.reason:"deadline_exceeded");
        return stop(reason,reason==="cancelled"?"denied":"timeout",dispatched?"ambiguous":"not_dispatched");
      }
      if(settled.kind==="exception") return stop("adapter_exception","internal","ambiguous");
      try{
        const parsed=parseAiAdapterResult(settled.value,request);
        const usage=parsed.result.usage;
        // Preserve usage, including on rejection. Unknown is never silently converted to zero.
        if(usage.state!=="unknown"&&(usage.inputTokens>routingRequest.inputTokenUpperBound||usage.outputTokens>request.maxOutputTokens))
          return stop("usage_limit_exceeded","invalid_output",parsed.disposition,usage);
        return finish(parsed.disposition,"adapter_result",parsed.result);
      }catch{
        // Correlation/shape failure means the gateway cannot reliably reconcile the raw response.
        return stop("invalid_adapter_result","invalid_output","ambiguous");
      }
    }finally{
      clearTimeout(timer);
      input.signal?.removeEventListener("abort",onAbort);
    }
  }});
}
