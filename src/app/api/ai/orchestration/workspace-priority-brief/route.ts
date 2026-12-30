import {hasConfiguredRequestOrigin} from "../../../../../lib/localRequestOrigin";
import {handlePriorityRuntime} from "../../../../../lib/ai/orchestration/workflows/priorityRuntimeHandler";
import {executePriorityRuntime} from "../../../../../lib/ai/orchestration/workflows/priorityRuntime";
import {runtimeTarget} from "../../../../../lib/ai/orchestration/workflows/priorityRuntimeTarget";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function POST(request:Request){
 return handlePriorityRuntime(request,{enabled:()=>runtimeTarget(process.env,"app")!==null,originAllowed:hasConfiguredRequestOrigin,execute:executePriorityRuntime});
}
