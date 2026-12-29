import type OpenAI from "openai";
import type { AiProviderAdapter } from "../../gateway/contracts";
import { createOpenAiAdapter } from "./adapter";

/** Compile-time check against OPOSSUM's installed SDK. No client or key is created here.
 * The adapter is hard-disabled in AIO.3, including direct invoke; this is staged wiring only.
 */
export function createOpenAiSdkAdapter(client:Pick<OpenAI,"responses">):AiProviderAdapter {
  return createOpenAiAdapter("live",async (body,options)=>
    client.responses.create(body,{signal:options.signal,timeout:options.timeoutMs,maxRetries:0}));
}
