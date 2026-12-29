import type { AiErrorCategory, AiModelRequest, AiTokenUsage } from "../../contracts/core";
import { adapterFailure, AI_GATEWAY_MAX_BYTES, verifyResponseText } from "../../gateway/contracts";
import type { AiAdapterContext, AiAdapterResult, AiProviderAdapter } from "../../gateway/contracts";

/** Minimal Responses API text request. No tools, storage request, streaming or background execution. */
export interface AiOpenAiRequestBody {
  readonly model: string;
  readonly input: string;
  readonly max_output_tokens: number;
  readonly store: false;
  readonly stream: false;
  readonly background: false;
}
export interface AiOpenAiTransportOptions {
  readonly signal: AbortSignal;
  readonly timeoutMs: number;
  readonly maxRetries: 0;
}
export type AiOpenAiTransport = (body:AiOpenAiRequestBody,options:AiOpenAiTransportOptions)=>Promise<unknown>;

export function buildOpenAiRequest(request:AiModelRequest):AiOpenAiRequestBody {
  if(request.providerId!=="openai"||request.responseKind!=="text") throw new Error("OpenAI adapter supports text fixtures only.");
  return {model:request.modelId,input:request.input,max_output_tokens:request.maxOutputTokens,store:false,stream:false,background:false};
}
function property(value:unknown,key:string):unknown {
  if(!value||typeof value!=="object") return undefined;
  const d=Object.getOwnPropertyDescriptor(value,key);
  return d&&"value" in d?d.value:undefined;
}
function readUsage(value:unknown):AiTokenUsage {
  const u=property(value,"usage"),input=property(u,"input_tokens"),output=property(u,"output_tokens");
  if(typeof input==="number"&&typeof output==="number"&&Number.isSafeInteger(input)&&Number.isSafeInteger(output)&&
      input>=0&&output>=0&&input<=100000000&&output<=100000000) return {state:"reported",inputTokens:input,outputTokens:output};
  return {state:"unknown"};
}
function readText(value:unknown):string|null {
  const output=property(value,"output");
  if(!Array.isArray(output)||output.length<1||output.length>100) return null;
  let text="", count=0;
  for(let i=0;i<output.length;i++){
    const item=property(output,String(i)),type=property(item,"type");
    if(type==="reasoning") continue; // No internal reasoning, summaries, or tool data exposed.
    if(type!=="message"||property(item,"role")!=="assistant"||property(item,"status")!=="completed") return null;
    const content=property(item,"content");
    if(!Array.isArray(content)||content.length<1||content.length>100) return null;
    for(let j=0;j<content.length;j++){
      const part=property(content,String(j));
      const t=property(part,"text");
      if(property(part,"type")!=="output_text"||typeof t!=="string"||t.length>AI_GATEWAY_MAX_BYTES) return null;
      if(++count>100||text.length+t.length>AI_GATEWAY_MAX_BYTES) return null;
      text+=t;
    }
  }
  try{return verifyResponseText(text,"text");}catch{return null;}
}
/** Responses API terminal/non-terminal mapping. Incomplete/refusal/tool output is never promoted to success. */
export function normalizeOpenAiResponse(response:unknown,request:AiModelRequest):AiAdapterResult {
  const usage=readUsage(response),status=property(response,"status");
  if(status!=="completed"){
    const terminal=status==="incomplete"||status==="failed"||status==="cancelled";
    return adapterFailure(request,"invalid_output",terminal?"confirmed_no_inflight":"ambiguous",usage);
  }
  const text=readText(response);
  if(text===null) return adapterFailure(request,"invalid_output","confirmed_no_inflight",usage);
  return {disposition:"confirmed_no_inflight",result:{outcome:"success",runId:request.runId,attemptId:request.attemptId,text,usage}};
}
function mapError(error:unknown):AiErrorCategory {
  const status=property(error,"status"),name=property(error,"name");
  if(name==="APIConnectionTimeoutError"||name==="AbortError"||status===408) return "timeout";
  if(status===401||status===403) return "denied";
  if(status===429) return "rate_limited";
  if(status===409) return "conflict";
  if(status===400||status===404||status===422) return "invalid_input";
  if(typeof status==="number"&&status>=500&&status<=599) return "unavailable";
  return "internal";
}
/** Factory accepts an injected transport. AIO.3 hard-blocks live mode both here and in the gateway. */
export function createOpenAiAdapter(execution:AiProviderAdapter["execution"],transport:AiOpenAiTransport):AiProviderAdapter {
  if(execution!=="live"&&execution!=="offline_fixture") throw new Error("Invalid OpenAI adapter mode.");
  return Object.freeze({
    providerId:"openai",execution,
    async invoke(request:AiModelRequest,context:AiAdapterContext):Promise<AiAdapterResult>{
      if(execution==="live"||request.providerId!=="openai"||request.responseKind!=="text") return adapterFailure(request,"denied","confirmed_no_inflight");
      if(context.signal.aborted) return adapterFailure(request,"timeout","confirmed_no_inflight");
      try{
        const body=buildOpenAiRequest(request);
        const response=await transport(body,{signal:context.signal,timeoutMs:context.timeoutMs,maxRetries:0});
        return normalizeOpenAiResponse(response,request);
      }catch(error){
        // Even a network/HTTP error does not prove zero billing or zero in-flight work.
        return adapterFailure(request,mapError(error),"ambiguous");
      }
    }
  });
}
