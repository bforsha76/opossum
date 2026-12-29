import {randomUUID} from "node:crypto";
import {parseAiContextRequest} from "../context/contracts";
import type {AiContextRequest} from "../context/contracts";
import {boundedList,distinct,invalid,lexical,record,uuid} from "../registry/metadata";

export const COMMAND_CENTER_LIMITS=Object.freeze({bodyBytes:8192,selectedIdsPerKind:20});
export type CommandCenterSelection=Readonly<{knowledgeRecordIds:readonly string[];projectRecordIds:readonly string[]}>;
export type CommandCenterRequest=Readonly<{context:AiContextRequest;selection:CommandCenterSelection}>;

/** IDs are user selections only. They never authorize records or identify the caller. */
export function parseCommandCenterRequest(raw:unknown,makeId:()=>string=randomUUID):CommandCenterRequest{
 const o=record(raw,"command center request",["version","workspaceId","query","includeKnowledge","includeProjects","includeIndustry","limitPerSource","knowledgeRecordIds","projectRecordIds"]);
 const context=parseAiContextRequest({version:o.version,requestId:makeId(),workspaceId:o.workspaceId,query:o.query,
  includeKnowledge:o.includeKnowledge,includeProjects:o.includeProjects,includeIndustry:o.includeIndustry,limitPerSource:o.limitPerSource});
 const ids=(value:unknown,enabled:boolean,field:string)=>{
  const result=boundedList(value,field,COMMAND_CENTER_LIMITS.selectedIdsPerKind).map(x=>uuid(x,field));
  distinct(result,x=>x,field);
  if(enabled!==Boolean(result.length))invalid(field);
  return Object.freeze(result.sort(lexical));
 };
 return Object.freeze({context:Object.freeze(context),selection:Object.freeze({
  knowledgeRecordIds:ids(o.knowledgeRecordIds,context.includeKnowledge,"knowledgeRecordIds"),
  projectRecordIds:ids(o.projectRecordIds,context.includeProjects,"projectRecordIds")
 })});
}
