import { AI_CAPABILITIES, AI_TASK_KINDS } from "../contracts/core";
import type { AiCapability, AiRequestMode, AiRoutingDecision, AiSensitivity, AiTaskKind } from "../contracts/core";
import { assertAiRegistry } from "../registry/registry";
import type { AiRegistry, AiRegistryModel } from "../registry/registry";
import { boundedList, choice, currency, distinct, flag, integer, invalid, lexical, metadataKey, modelKey, record, uuid, version } from "../registry/metadata";

/** Server-derived metadata only. No prompts, source content, credentials or executable instructions. */
export interface AiRouteRequest {
  readonly version: 1;
  readonly requestId: string;
  readonly workspaceId: string;
  readonly task: AiTaskKind;
  readonly mode: AiRequestMode;
  readonly sensitivity: AiSensitivity;
  /** Conservative total input upper estimate, including context, instructions and overhead. */
  readonly inputTokenUpperBound: number;
  readonly maxOutputTokens: number;
  readonly requiredCapabilities: readonly AiCapability[];
}
export interface AiRouteRule {
  readonly providerId: string;
  readonly modelId: string;
  readonly priority: number;
  readonly allowedSensitivities: readonly ("public" | "workspace_private")[];
  readonly allowFallback: boolean;
}
export interface AiRoutingPolicy {
  readonly version: 1;
  readonly policyVersion: string;
  readonly workspaceId: string;
  readonly enabled: boolean;
  readonly allowedTasks: readonly AiTaskKind[];
  readonly ranking: "lowest_cost" | "priority_then_cost";
  readonly currency: string;
  /** Total prospective token-cost ceiling across the initial attempt and fallbacks. */
  readonly maxTotalCostMicrounits: number;
  readonly maxEstimatedLatencyMs: number | null;
  readonly maxFallbacks: number;
  readonly allowCrossProviderFallback: boolean;
  readonly routes: readonly AiRouteRule[];
}
export interface AiRouteCandidate {
  readonly providerId: string;
  readonly modelId: string;
  readonly priority: number;
  readonly priceVersion: string;
  readonly currency: string;
  readonly estimatedUpperCostMicrounits: number;
  readonly estimatedLatencyMs: number | null;
}
export type AiRouteExclusionCode = "provider_missing" | "model_missing" | "provider_disabled" |
  "model_unavailable" | "sensitivity_not_allowed" | "capability_mismatch" | "context_limit" |
  "output_limit" | "price_unknown" | "currency_mismatch" | "latency_unknown" | "latency_limit" |
  "budget_exceeded" | "not_fallback" | "already_attempted" | "cross_provider_blocked";
export interface AiRouteExclusion {
  readonly providerId: string;
  readonly modelId: string;
  readonly code: AiRouteExclusionCode;
}
export interface AiRoutePlan {
  readonly version: 1;
  readonly registryVersion: string;
  readonly workspaceId: string;
  readonly requestId: string;
  readonly decision: AiRoutingDecision;
  readonly selected: AiRouteCandidate | null;
  /** Allowlisted candidates only; internal diagnostic data, not a user-facing disclosure. */
  readonly exclusions: readonly AiRouteExclusion[];
  readonly remainingBudgetBeforeSelectionMicrounits: number;
}
export interface AiPreviousAttempt {
  readonly providerId: string;
  readonly modelId: string;
  readonly failure: "unavailable" | "rate_limited" | "timeout" | "invalid_output" | "denied" | "internal";
  readonly disposition: "confirmed_no_inflight" | "ambiguous";
  /** Actual settled charge or conservative retained reservation, derived from trusted records. */
  readonly consumedOrReservedMicrounits: number;
}
export interface AiFallbackHistory {
  readonly version: 1;
  readonly originalRequest: AiRouteRequest;
  readonly policyVersion: string;
  readonly currency: string;
  readonly attempts: readonly AiPreviousAttempt[];
}
const MAX_TOKENS = 100000000;
const MAX_MONEY = Number.MAX_SAFE_INTEGER;

export function parseAiRouteRequest(value: unknown): AiRouteRequest {
  const o = record(value, "route request", ["version","requestId","workspaceId","task","mode","sensitivity","inputTokenUpperBound","maxOutputTokens","requiredCapabilities"]);
  const task = choice(o.task, AI_TASK_KINDS, "task");
  const mode = choice(o.mode, ["observer","advisor","draft"], "mode");
  if ((task === "draft_action_proposal") !== (mode === "draft")) invalid("task/mode");
  const requiredCapabilities = boundedList(o.requiredCapabilities, "requiredCapabilities", AI_CAPABILITIES.length)
    .map(c => choice(c, AI_CAPABILITIES, "capability"));
  distinct(requiredCapabilities, c=>c, "requiredCapabilities");
  return {
    version: version(o.version), requestId: uuid(o.requestId,"requestId"), workspaceId: uuid(o.workspaceId,"workspaceId"),
    task, mode, sensitivity: choice(o.sensitivity,["public","workspace_private","restricted"],"sensitivity"),
    inputTokenUpperBound: integer(o.inputTokenUpperBound,"inputTokenUpperBound",1,MAX_TOKENS),
    maxOutputTokens: integer(o.maxOutputTokens,"maxOutputTokens",1,MAX_TOKENS),
    requiredCapabilities: requiredCapabilities.sort(lexical)
  };
}

export function parseAiRoutingPolicy(value: unknown): AiRoutingPolicy {
  const o = record(value,"routing policy",["version","policyVersion","workspaceId","enabled","allowedTasks","ranking","currency","maxTotalCostMicrounits","maxEstimatedLatencyMs","maxFallbacks","allowCrossProviderFallback","routes"]);
  const allowedTasks = boundedList(o.allowedTasks,"allowedTasks",AI_TASK_KINDS.length).map(t=>choice(t,AI_TASK_KINDS,"task"));
  distinct(allowedTasks,t=>t,"allowedTasks");
  const routes = boundedList(o.routes,"routes",500).map((v): AiRouteRule => {
    const r = record(v,"route rule",["providerId","modelId","priority","allowedSensitivities","allowFallback"]);
    const allowedSensitivities = boundedList(r.allowedSensitivities,"allowedSensitivities",2)
      .map(s=>choice(s,["public","workspace_private"] as const,"allowedSensitivity"));
    distinct(allowedSensitivities,s=>s,"allowedSensitivities");
    return {providerId:metadataKey(r.providerId,"providerId"),modelId:metadataKey(r.modelId,"modelId"),
      priority:integer(r.priority,"priority",0,10000),allowedSensitivities,allowFallback:flag(r.allowFallback,"allowFallback")};
  });
  distinct(routes,r=>modelKey(r.providerId,r.modelId),"routes");
  return {
    version:version(o.version),policyVersion:metadataKey(o.policyVersion,"policyVersion"),
    workspaceId:uuid(o.workspaceId,"workspaceId"),enabled:flag(o.enabled,"enabled"),allowedTasks,
    ranking:choice(o.ranking,["lowest_cost","priority_then_cost"],"ranking"),currency:currency(o.currency,"currency"),
    maxTotalCostMicrounits:integer(o.maxTotalCostMicrounits,"maxTotalCostMicrounits",0,MAX_MONEY),
    maxEstimatedLatencyMs:o.maxEstimatedLatencyMs===null?null:integer(o.maxEstimatedLatencyMs,"maxEstimatedLatencyMs",1,3600000),
    maxFallbacks:integer(o.maxFallbacks,"maxFallbacks",0,3),
    allowCrossProviderFallback:flag(o.allowCrossProviderFallback,"allowCrossProviderFallback"),routes
  };
}

function parseHistory(value:unknown):AiFallbackHistory {
  const o=record(value,"fallback history",["version","originalRequest","policyVersion","currency","attempts"]);
  const attempts=boundedList(o.attempts,"attempts",4).map((v):AiPreviousAttempt=>{
    const a=record(v,"attempt",["providerId","modelId","failure","disposition","consumedOrReservedMicrounits"]);
    return {providerId:metadataKey(a.providerId,"providerId"),modelId:metadataKey(a.modelId,"modelId"),
      failure:choice(a.failure,["unavailable","rate_limited","timeout","invalid_output","denied","internal"],"failure"),
      disposition:choice(a.disposition,["confirmed_no_inflight","ambiguous"],"disposition"),
      consumedOrReservedMicrounits:integer(a.consumedOrReservedMicrounits,"consumedOrReservedMicrounits",0,MAX_MONEY)};
  });
  if (!attempts.length) invalid("attempts");
  distinct(attempts,a=>modelKey(a.providerId,a.modelId),"attempts");
  return {version:version(o.version),originalRequest:parseAiRouteRequest(o.originalRequest),
    policyVersion:metadataKey(o.policyVersion,"policyVersion"),currency:currency(o.currency,"currency"),attempts};
}

/** Exact integer arithmetic, rounded upward separately for input and output.
 * Returns null for unknown price or unrepresentable totals. Token-cost estimate only.
 */
function estimateCost(m:AiRegistryModel, r:AiRouteRequest):number|null {
  const price=m.descriptor.price;
  if(price.state!=="verified") return null;
  const million=1000000n;
  const ceil=(n:bigint)=>(n+million-1n)/million;
  const cost=ceil(BigInt(r.inputTokenUpperBound)*BigInt(price.inputMicrounitsPerMillionTokens)) +
    ceil(BigInt(r.maxOutputTokens)*BigInt(price.outputMicrounitsPerMillionTokens));
  return cost>BigInt(MAX_MONEY)?null:Number(cost);
}
function ruleOrder(a:AiRouteRule,b:AiRouteRule):number {
  return lexical(a.providerId,b.providerId)||lexical(a.modelId,b.modelId);
}
function canUseProvider(rule:AiRouteRule,r:AiRouteRequest,p:AiRoutingPolicy,primaryProvider:string):boolean {
  return rule.providerId===primaryProvider || (r.sensitivity==="public" && p.allowCrossProviderFallback);
}

function evaluate(registry:AiRegistry,r:AiRouteRequest,p:AiRoutingPolicy,rule:AiRouteRule,remaining:number,
  history:readonly AiPreviousAttempt[]):AiRouteCandidate|AiRouteExclusionCode {
  if (r.sensitivity==="restricted" || !rule.allowedSensitivities.includes(r.sensitivity)) return "sensitivity_not_allowed";
  if (history.length) {
    if (history.some(a=>a.providerId===rule.providerId&&a.modelId===rule.modelId)) return "already_attempted";
    if (!rule.allowFallback) return "not_fallback";
    if (!canUseProvider(rule,r,p,history[0].providerId)) return "cross_provider_blocked";
  }
  const provider=registry.getProvider(rule.providerId);
  if(!provider) return "provider_missing";
  const entry=registry.getModel(rule.providerId,rule.modelId);
  if(!entry) return "model_missing";
  if(provider.configuration!=="configured") return "provider_disabled";
  const m=entry.descriptor;
  if(m.availability!=="available") return "model_unavailable";
  // This release handles textual tasks: text is mandatory, additional capabilities cannot be downgraded.
  const required=new Set<AiCapability>(["text",...r.requiredCapabilities]);
  if([...required].some(c=>!m.capabilities.includes(c)||!provider.capabilities.includes(c))) return "capability_mismatch";
  if(r.maxOutputTokens>m.outputTokenLimit) return "output_limit";
  if(r.inputTokenUpperBound+r.maxOutputTokens>m.contextTokenLimit) return "context_limit";
  if(m.price.state!=="verified") return "price_unknown";
  if(m.price.currency!==p.currency) return "currency_mismatch";
  if(p.maxEstimatedLatencyMs!==null){
    if(entry.estimatedLatencyMs===null) return "latency_unknown";
    if(entry.estimatedLatencyMs>p.maxEstimatedLatencyMs) return "latency_limit";
  }
  const cost=estimateCost(entry,r);
  if(cost===null||cost>remaining) return "budget_exceeded";
  return {providerId:rule.providerId,modelId:rule.modelId,priority:rule.priority,priceVersion:m.price.priceVersion,
    currency:p.currency,estimatedUpperCostMicrounits:cost,estimatedLatencyMs:entry.estimatedLatencyMs};
}
function rank(a:AiRouteCandidate,b:AiRouteCandidate,p:AiRoutingPolicy):number {
  const costs=a.estimatedUpperCostMicrounits-b.estimatedUpperCostMicrounits, priority=a.priority-b.priority;
  return (p.ranking==="lowest_cost"?(costs||priority):(priority||costs)) ||
    lexical(a.providerId,b.providerId)||lexical(a.modelId,b.modelId);
}

function plan(registry:AiRegistry,request:unknown,policy:unknown,expectedWorkspaceId:string,history?:AiFallbackHistory):AiRoutePlan {
  assertAiRegistry(registry);
  const r=parseAiRouteRequest(request),p=parseAiRoutingPolicy(policy);
  const expected=uuid(expectedWorkspaceId,"expectedWorkspaceId");
  const base={version:1 as const,registryVersion:registry.registryVersion,workspaceId:expected,requestId:r.requestId};
  let remaining=p.maxTotalCostMicrounits;
  const no=(outcome:"denied"|"unavailable",reason:string,exclusions:AiRouteExclusion[]=[]):AiRoutePlan=>({
    ...base,decision:{outcome,policyVersion:p.policyVersion,reason},selected:null,
    exclusions,remainingBudgetBeforeSelectionMicrounits:remaining
  });
  if(r.workspaceId!==expected||p.workspaceId!==expected) return {
    ...base,decision:{outcome:"denied",policyVersion:"unverified",reason:"workspace_mismatch"},
    selected:null,exclusions:[],remainingBudgetBeforeSelectionMicrounits:0
  };
  if(!p.enabled) return no("denied","policy_disabled");
  if(r.sensitivity==="restricted") return no("denied","restricted_data");
  if(r.mode==="draft") return no("denied","draft_mode_disabled");
  if(!p.allowedTasks.includes(r.task)) return no("denied","task_not_allowed");
  if(!p.routes.some(rule=>rule.allowedSensitivities.includes(r.sensitivity as "public"|"workspace_private")))
    return no("denied","no_egress_allowlist");
  const previous=history?.attempts??[];
  if(history){
    if(JSON.stringify(history.originalRequest)!==JSON.stringify(r)||history.policyVersion!==p.policyVersion||history.currency!==p.currency)
      return no("denied","fallback_binding_mismatch");
    let used=0n;
    for(let i=0;i<previous.length;i++){
      const a=previous[i];
      const rule=p.routes.find(rule=>rule.providerId===a.providerId&&rule.modelId===a.modelId);
      if(!rule||!rule.allowedSensitivities.includes(r.sensitivity as "public"|"workspace_private")||
        (i>0&&(!rule.allowFallback||!canUseProvider(rule,r,p,previous[0].providerId))))
        return no("denied","fallback_history_policy_mismatch");
      // Timeout or uncertain billing/outcome requires reconciliation, not automatic fallback.
      if(a.disposition!=="confirmed_no_inflight"||a.failure==="timeout") return no("unavailable","reconciliation_required");
      if(a.failure!=="unavailable"&&a.failure!=="rate_limited") return no("denied","failure_not_fallback_eligible");
      used+=BigInt(a.consumedOrReservedMicrounits);
    }
    if(used>BigInt(p.maxTotalCostMicrounits)){remaining=0;return no("unavailable","budget_exhausted");}
    remaining=p.maxTotalCostMicrounits-Number(used);
    if(previous.length>p.maxFallbacks) return no("unavailable","fallback_limit");
  }
  const eligible:AiRouteCandidate[]=[], exclusions:AiRouteExclusion[]=[];
  for(const rule of [...p.routes].sort(ruleOrder)){
    const result=evaluate(registry,r,p,rule,remaining,previous);
    if(typeof result==="string") exclusions.push({providerId:rule.providerId,modelId:rule.modelId,code:result});
    else eligible.push(result);
  }
  eligible.sort((a,b)=>rank(a,b,p));
  const selected=eligible[0];
  if(!selected) return no("unavailable","no_eligible_model",exclusions);
  const remainingAfter=remaining-selected.estimatedUpperCostMicrounits;
  const anchorProvider=previous[0]?.providerId??selected.providerId;
  const fallbackEligible=previous.length<p.maxFallbacks && eligible.slice(1).some(candidate=>{
    const rule=p.routes.find(r=>r.providerId===candidate.providerId&&r.modelId===candidate.modelId)!;
    return rule.allowFallback && canUseProvider(rule,r,p,anchorProvider) && candidate.estimatedUpperCostMicrounits<=remainingAfter;
  });
  return {
    ...base,decision:{outcome:"selected",providerId:selected.providerId,modelId:selected.modelId,policyVersion:p.policyVersion,
      reason:history?"eligible_fallback":p.ranking,fallbackEligible},
    selected,exclusions,remainingBudgetBeforeSelectionMicrounits:remaining
  };
}
/** Pure advisory routing decision. The caller must authenticate, classify, and authorize all metadata. */
export function selectAiModel(registry:AiRegistry,request:unknown,policy:unknown,expectedWorkspaceId:string):AiRoutePlan{
  return plan(registry,request,policy,expectedWorkspaceId);
}
/** Re-plan using fresh registry and policy and trusted, settled attempt history. Does NOT dispatch. */
export function selectAiFallback(registry:AiRegistry,request:unknown,policy:unknown,expectedWorkspaceId:string,history:unknown):AiRoutePlan{
  return plan(registry,request,policy,expectedWorkspaceId,parseHistory(history));
}
