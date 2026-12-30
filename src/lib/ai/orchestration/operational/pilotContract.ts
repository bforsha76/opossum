export const PILOT_MODEL = "qwen2.5-coder:7b";
export const PILOT_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
export type PilotCommand = Readonly<{action:"propose"|"approve"|"deny";probeId:string}>;
export type PilotProjection = Readonly<{probeId:string;state:"proposed"|"approved"|"denied";provider:"ollama";model:typeof PILOT_MODEL;syntheticOnly:true;providerTokenCostMicrounits:"0"}>;
export function parsePilotCommand(raw:unknown):PilotCommand|null{
  if(!raw||typeof raw!=="object"||Array.isArray(raw))return null;
  const r=raw as Record<string,unknown>;
  if(Object.keys(r).length!==2||!Object.hasOwn(r,"action")||!Object.hasOwn(r,"probeId")||
    (r.action!=="propose"&&r.action!=="approve"&&r.action!=="deny")||typeof r.probeId!=="string"||!PILOT_ID.test(r.probeId)||r.probeId==="00000000-0000-0000-0000-000000000000")return null;
  return {action:r.action,probeId:r.probeId};
}
export function parsePilotProjection(value:unknown,command:PilotCommand):PilotProjection|null{
  if(!value||typeof value!=="object"||Array.isArray(value))return null;
  const r=value as Record<string,unknown>,state=command.action==="propose"?"proposed":command.action==="approve"?"approved":"denied";
  if(Object.keys(r).length!==6||r.probeId!==command.probeId||r.state!==state||r.provider!=="ollama"||r.model!==PILOT_MODEL||r.syntheticOnly!==true||r.providerTokenCostMicrounits!=="0")return null;
  return {probeId:command.probeId,state,provider:"ollama",model:PILOT_MODEL,syntheticOnly:true,providerTokenCostMicrounits:"0"};
}
