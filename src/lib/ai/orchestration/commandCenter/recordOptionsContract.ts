import {boundedList,choice,distinct,record,uuid,version} from "../registry/metadata";
export const RECORD_OPTIONS_LIMIT=50;
export type RecordKind="knowledge"|"projects";
export type RecordOption=Readonly<{id:string;title:string;titleTruncated:boolean}>;
export type RecordOptionsRequest=Readonly<{version:1;workspaceId:string;kind:RecordKind;after:string|null}>;
export type RecordOptionsPage=Readonly<{version:1;workspaceId:string;kind:RecordKind;records:readonly RecordOption[];nextCursor:string|null}>;
export function parseRecordOptionsRequest(raw:unknown):RecordOptionsRequest{
 const o=record(raw,"record options request",["version","workspaceId","kind","after"]);
 return {version:version(o.version),workspaceId:uuid(o.workspaceId,"workspaceId"),kind:choice(o.kind,["knowledge","projects"],"kind"),after:o.after===null?null:uuid(o.after,"after")};
}
export function parseRecordOptionsPage(raw:unknown,request:RecordOptionsRequest):RecordOptionsPage{
 const o=record(raw,"record options page",["version","workspaceId","kind","records","nextCursor"]);
 if(uuid(o.workspaceId,"workspaceId")!==request.workspaceId||o.kind!==request.kind)throw Error("Record options scope mismatch.");
 const records=boundedList(o.records,"records",RECORD_OPTIONS_LIMIT).map(item=>{
  const v=record(item,"option",["id","title","titleTruncated"]);
  if(typeof v.title!=="string"||Array.from(v.title).length>256||v.title.includes("\u0000")||typeof v.titleTruncated!=="boolean")throw Error("Invalid record option.");
  return {id:uuid(v.id,"id"),title:v.title,titleTruncated:v.titleTruncated};
 });
 distinct(records,r=>r.id,"record option IDs");
 if(records.some((r,i)=>r.id<=(i?records[i-1].id:request.after??"")))throw Error("Record options order mismatch.");
 const nextCursor=o.nextCursor===null?null:uuid(o.nextCursor,"nextCursor");
 if(nextCursor!==null&&(records.length!==RECORD_OPTIONS_LIMIT||nextCursor!==records.at(-1)?.id))throw Error("Invalid record options cursor.");
 return {version:version(o.version),workspaceId:request.workspaceId,kind:request.kind,records,nextCursor};
}
