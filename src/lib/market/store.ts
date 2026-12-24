import type { PoolClient } from "pg";
import { validId, validDate, stages, marketRoles, type MarketKind, type MarketData, type MarketSeed } from "./model";

export class MarketError extends Error {
  constructor(readonly status:number,message:string){super(message);}
}
const tables={customer:"market_customers",contact:"market_contacts",opportunity:"market_opportunities",activity:"market_activities"} as const;
const base='t.record_id AS id,t.revision,(r.lifecycle_status=\'archived\') AS archived,r.created_at AS "createdAt"';
const join='JOIN public.opossum_records r ON (r.workspace_id,r.id)=(t.workspace_id,t.record_id)';
const where="WHERE t.workspace_id=$1 AND r.lifecycle_status IN ('active','archived')";
export async function loadMarket(client:PoolClient,w:string):Promise<MarketData>{
 const customers=await client.query<MarketData["customers"][number]>(`SELECT ${base},t.name,t.kind,t.email,t.phone,t.address,t.notes FROM public.market_customers t ${join} ${where} ORDER BY lower(t.name),t.record_id`,[w]);
 const contacts=await client.query<MarketData["contacts"][number]>(`SELECT ${base},t.customer_id AS "customerId",t.name,t.title,t.email,t.phone FROM public.market_contacts t ${join} ${where} ORDER BY lower(t.name),t.record_id`,[w]);
 const opportunities=await client.query<MarketData["opportunities"][number]>(`SELECT ${base},t.customer_id AS "customerId",t.contact_id AS "contactId",t.title,
 CASE WHEN a.estimate_id IS NOT NULL THEN 'won' ELSE t.stage END stage,t.amount::text,t.probability,t.expected_close::text AS "expectedClose",t.source,t.notes,
 l.estimate_id AS "estimateId",e.title AS "estimateTitle",e.status AS "estimateStatus",coalesce(er.lifecycle_status='active',false) AS "estimateActive",e.estimated_price::text AS "estimatePrice",
 a.project_id AS "projectId",p.name AS "projectName",coalesce(pr.lifecycle_status='active',false) AS "projectActive",h.snapshot->>'estimatedPrice' AS "awardPrice"
 FROM public.market_opportunities t ${join}
 LEFT JOIN public.market_estimate_links l ON (l.workspace_id,l.opportunity_id)=(t.workspace_id,t.record_id)
 LEFT JOIN public.estimate_records e ON (e.workspace_id,e.record_id)=(l.workspace_id,l.estimate_id)
 LEFT JOIN public.opossum_records er ON (er.workspace_id,er.id)=(e.workspace_id,e.record_id)
 LEFT JOIN public.estimate_awards a ON (a.workspace_id,a.estimate_id)=(l.workspace_id,l.estimate_id)
 LEFT JOIN public.estimate_revisions h ON (h.workspace_id,h.estimate_record_id,h.revision)=(a.workspace_id,a.estimate_id,a.revision)
 LEFT JOIN public.projects p ON (p.workspace_id,p.record_id)=(a.workspace_id,a.project_id)
 LEFT JOIN public.opossum_records pr ON (pr.workspace_id,pr.id)=(p.workspace_id,p.record_id)
 ${where} ORDER BY r.updated_at DESC,t.record_id`,[w]);
 const activities=await client.query<MarketData["activities"][number]>(`SELECT ${base},t.customer_id AS "customerId",t.opportunity_id AS "opportunityId",
 t.kind,t.title,t.notes,t.event_date::text date,t.assigned_user_id AS "assignedUserId",u.display_name assignee,t.completed_at AS "completedAt"
 FROM public.market_activities t ${join} LEFT JOIN public.users u ON u.id=t.assigned_user_id
 ${where} ORDER BY t.event_date DESC,r.created_at DESC,t.record_id`,[w]);
 const members=await client.query<{id:string;name:string}>(`SELECT u.id,u.display_name name FROM public.workspace_members m JOIN public.users u ON u.id=m.user_id WHERE m.workspace_id=$1 AND m.status='active' AND u.status='active' ORDER BY lower(u.display_name),u.id`,[w]);
 return {customers:customers.rows,contacts:contacts.rows,opportunities:opportunities.rows,activities:activities.rows,members:members.rows};
}
type Input=Record<string,unknown>;
const error=(message:string)=>new MarketError(400,message);
function id(value:unknown,label:string){if(!validId(value))throw error("Choose a valid "+label+".");return value.toLowerCase();}
function optionalId(value:unknown,label:string){return value===null||value===""||value===undefined?null:id(value,label);}
function text(value:unknown,max:number,label:string,required=false){
 if(value===undefined&&!required)return "";
 if(typeof value!=="string"||value.includes("\0")||value.trim().length>max||(required&&!value.trim()))throw error(label+" is required or exceeds "+max+" characters.");
 return value.trim();
}
function email(value:unknown){const s=text(value,254,"Email");if(s&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s))throw error("Enter a valid email address.");return s;}
function date(value:unknown,required=false){if(!required&&(value===""||value==null))return null;if(!validDate(value))throw error("Choose a valid date.");return value;}
function checkChoice<T extends string>(value:unknown,choices:readonly T[],label:string):T{if(typeof value!=="string"||!choices.includes(value as T))throw error("Choose a valid "+label+".");return value as T;}
function amount(value:unknown){if(typeof value!=="string"||!/^\d{1,12}(\.\d{1,2})?$/.test(value))throw error("Enter a non-negative USD amount with up to two decimals.");return value;}
function probability(value:unknown){if(typeof value!=="number"||!Number.isInteger(value)||value<0||value>100)throw error("Probability must be an integer from 0 to 100.");return value;}
export function validateMarketFields(kind:MarketKind,input:Input){
 if(kind==="customer")return {name:text(input.name,200,"Customer name",true),kind:checkChoice(input.kind,["individual","company"],"customer type"),email:email(input.email),phone:text(input.phone,80,"Phone"),address:text(input.address,1000,"Address"),notes:text(input.notes,2000,"Notes")};
 if(kind==="contact")return {name:text(input.name,200,"Contact name",true),title:text(input.title,150,"Job title"),email:email(input.email),phone:text(input.phone,80,"Phone")};
 if(kind==="opportunity"){
  const stage=checkChoice(input.stage,stages.filter(s=>s!=="won"),"stage");
  return {contact_id:optionalId(input.contactId,"contact"),title:text(input.title,200,"Opportunity",true),stage,amount:amount(input.amount),probability:probability(input.probability),expected_close:date(input.expectedClose),source:text(input.source,150,"Lead source"),notes:text(input.notes,2000,"Notes")};
 }
 const activityKind=checkChoice(input.kind,["follow_up","email","call","meeting","note"],"activity type");
 return {kind:activityKind,title:text(input.title,200,"Subject",true),notes:text(input.notes,2000,"Notes"),event_date:date(input.date,true),assigned_user_id:activityKind==="follow_up"?optionalId(input.assignedUserId,"assignee"):null};
}
export async function marketLock(client:PoolClient,w:string){
 await client.query("SELECT pg_advisory_xact_lock(hashtextextended('opossum-market:' || $1::text,0))",[w.toLowerCase()]);
}
async function audit(client:PoolClient,w:string,user:string,record:string,action:string,details:object={}){
 await client.query("INSERT INTO public.opossum_audit_log(workspace_id,actor_user_id,record_id,module_key,action,new_data) VALUES($1,$2,$3,'market',$4,$5::jsonb)",[w,user,record,action,JSON.stringify(details)]);
}
async function activeCustomer(client:PoolClient,w:string,c:string){
 const q=await client.query(`SELECT 1 FROM public.market_customers t ${join} WHERE t.workspace_id=$1 AND t.record_id=$2 AND r.lifecycle_status='active'`,[w,c]);
 if(!q.rowCount)throw new MarketError(409,"Choose an active customer in this workspace.");
}
async function validateRelations(client:PoolClient,w:string,c:string,fields:Record<string,unknown>,opp:string|null){
 if(fields.contact_id){
  const result=await client.query(`SELECT 1 FROM public.market_contacts t ${join} WHERE t.workspace_id=$1 AND t.customer_id=$2 AND t.record_id=$3 AND r.lifecycle_status='active'`,[w,c,fields.contact_id]);
  if(!result.rowCount)throw new MarketError(409,"Choose an active contact belonging to this customer.");
 }
 if(opp){
  const result=await client.query(`SELECT 1 FROM public.market_opportunities t ${join} WHERE t.workspace_id=$1 AND t.customer_id=$2 AND t.record_id=$3 AND r.lifecycle_status='active'`,[w,c,opp]);
  if(!result.rowCount)throw new MarketError(409,"Choose an active opportunity belonging to this customer.");
 }
 if(fields.assigned_user_id){
  const result=await client.query("SELECT 1 FROM public.workspace_members m JOIN public.users u ON u.id=m.user_id WHERE m.workspace_id=$1 AND m.user_id=$2 AND m.status='active' AND u.status='active'",[w,fields.assigned_user_id]);
  if(!result.rowCount)throw new MarketError(409,"Choose an active workspace member.");
 }
}
export async function marketMutation(client:PoolClient,w:string,user:string,role:string,input:Input){
 if(!marketRoles.some(r=>r===role))throw new MarketError(403,"You cannot modify Market records.");
 const kind=checkChoice(input.entity,["customer","contact","opportunity","activity"],"record type");
 const action=checkChoice(input.action,["create","update","archive","restore","delete","complete","reopen"],"action");
 if(action==="delete"&&role!=="owner")throw new MarketError(403,"Only a workspace owner can permanently delete archived records.");
 await marketLock(client,w);
 const table=tables[kind];
 if(action==="create"){
  const fields:Record<string,unknown>=validateMarketFields(kind,input);
  if(kind!=="customer"){
   const c=id(input.customerId,"customer");await activeCustomer(client,w,c);fields.customer_id=c;
   const opp=kind==="activity"?optionalId(input.opportunityId,"opportunity"):null;
   if(kind==="activity")fields.opportunity_id=opp;
   await validateRelations(client,w,c,fields,opp);
  }
  const core=await client.query<{id:string}>("INSERT INTO public.opossum_records(workspace_id,module_key,record_type,created_by) VALUES($1,'market',$2,$3) RETURNING id",[w,kind,user]);
  const record=core.rows[0].id;
  const keys=Object.keys(fields);
  await client.query(`INSERT INTO public.${table}(workspace_id,record_id,${keys.join(",")}) VALUES($1,$2,${keys.map((_,i)=>"$"+(i+3)).join(",")})`,[w,record,...Object.values(fields)]);
  await audit(client,w,user,record,"market."+kind+".created");
  return {id:record};
 }
 const record=id(input.id,"record");
 if(!Number.isInteger(input.revision)||Number(input.revision)<1)throw error("A valid record revision is required.");
 const locked=await client.query(`SELECT t.*,r.lifecycle_status FROM public.${table} t ${join} WHERE t.workspace_id=$1 AND t.record_id=$2 AND r.lifecycle_status IN ('active','archived') FOR UPDATE OF t,r`,[w,record]);
 const row=locked.rows[0];
 if(!row)throw new MarketError(404,"Record not found in this workspace.");
 if(row.revision!==input.revision)throw new MarketError(409,"This record changed in another session. Refresh before retrying.");
 if(kind==="activity"&&row.kind!=="follow_up")throw new MarketError(409,"Recorded communications are immutable. Add a correction as a new note.");
 if(action==="delete"){
  if(row.lifecycle_status!=="archived"||input.confirm!=="DELETE")throw new MarketError(409,"Archive the record first and confirm permanent deletion.");
  await client.query(`DELETE FROM public.${table} WHERE workspace_id=$1 AND record_id=$2`,[w,record]);
  await client.query("DELETE FROM public.opossum_records WHERE workspace_id=$1 AND id=$2",[w,record]);
  await audit(client,w,user,record,"market."+kind+".deleted");
  return {id:record};
 }
 if(action==="archive"||action==="restore"){
  const archived=action==="archive";
  if(row.lifecycle_status!==(archived?"active":"archived"))throw new MarketError(409,"Record is already in that lifecycle state.");
  if(!archived&&kind!=="customer"){await activeCustomer(client,w,row.customer_id);await validateRelations(client,w,row.customer_id,{contact_id:row.contact_id},row.opportunity_id);}
  await client.query("UPDATE public.opossum_records SET lifecycle_status=$3::varchar,archived_at=CASE WHEN $3::varchar='archived' THEN now() ELSE NULL END,updated_at=now() WHERE workspace_id=$1 AND id=$2",[w,record,archived?"archived":"active"]);
  await client.query(`UPDATE public.${table} SET revision=revision+1 WHERE workspace_id=$1 AND record_id=$2`,[w,record]);
 }else{
  if(row.lifecycle_status!=="active")throw new MarketError(409,"Restore the archived record before editing.");
  if(kind!=="customer")await activeCustomer(client,w,row.customer_id);
  if(action==="complete"||action==="reopen"){
   if(kind!=="activity")throw error("Only follow-ups can be completed or reopened.");
   await validateRelations(client,w,row.customer_id,{},row.opportunity_id);
   if(Boolean(row.completed_at)===(action==="complete"))throw new MarketError(409,"Follow-up already has that status.");
   await client.query("UPDATE public.market_activities SET completed_at=CASE WHEN $3 THEN now() ELSE NULL END,revision=revision+1 WHERE workspace_id=$1 AND record_id=$2",[w,record,action==="complete"]);
  }else if(action==="update"){
   if(kind==="opportunity"&&(await client.query("SELECT 1 FROM public.market_estimate_links l JOIN public.estimate_awards a ON (a.workspace_id,a.estimate_id)=(l.workspace_id,l.estimate_id) WHERE l.workspace_id=$1 AND l.opportunity_id=$2",[w,record])).rowCount)throw new MarketError(409,"Awarded sales are historical records. Manage changes through the awarded project.");
   const fields:Record<string,unknown>=validateMarketFields(kind,input);
   if(kind==="activity"&&fields.kind!==row.kind)throw error("Activity type cannot change.");
   if(kind!=="customer")await validateRelations(client,w,row.customer_id,fields,row.opportunity_id);
   const keys=Object.keys(fields);
   await client.query(`UPDATE public.${table} SET ${keys.map((k,i)=>k+"=$"+(i+3)).join(",")},revision=revision+1 WHERE workspace_id=$1 AND record_id=$2`,[w,record,...Object.values(fields)]);
  }
  await client.query("UPDATE public.opossum_records SET updated_at=now() WHERE workspace_id=$1 AND id=$2",[w,record]);
 }
 await audit(client,w,user,record,"market."+kind+"."+action,{revision:row.revision+1});
 return {id:record};
}
export async function findMarketSeed(client:Pick<PoolClient,"query">,w:string,opportunityId:string):Promise<MarketSeed|null>{
 const result=await client.query<MarketSeed>(`SELECT o.record_id id,o.title,c.name AS "customerName",c.address AS "customerAddress"
 FROM public.market_opportunities o JOIN public.market_customers c ON (c.workspace_id,c.record_id)=(o.workspace_id,o.customer_id)
 JOIN public.opossum_records r ON (r.workspace_id,r.id)=(o.workspace_id,o.record_id)
 JOIN public.opossum_records cr ON (cr.workspace_id,cr.id)=(c.workspace_id,c.record_id)
 WHERE o.workspace_id=$1 AND o.record_id=$2 AND r.lifecycle_status='active' AND cr.lifecycle_status='active' AND o.stage<>'lost'
 AND NOT EXISTS(SELECT 1 FROM public.market_estimate_links l WHERE l.workspace_id=o.workspace_id AND l.opportunity_id=o.record_id)`,[w,opportunityId]);
 return result.rows[0]??null;
}
export async function associateMarketEstimate(client:PoolClient,w:string,user:string,opportunityId:string,estimateId:string){
 await client.query("INSERT INTO public.market_estimate_links(workspace_id,opportunity_id,estimate_id) VALUES($1,$2,$3)",[w,opportunityId,estimateId]);
 await client.query("UPDATE public.market_opportunities SET stage=CASE WHEN stage IN ('lead','qualified') THEN 'estimating' ELSE stage END,revision=revision+1 WHERE workspace_id=$1 AND record_id=$2",[w,opportunityId]);
 await client.query("UPDATE public.opossum_records SET updated_at=now() WHERE workspace_id=$1 AND id=$2",[w,opportunityId]);
 await audit(client,w,user,opportunityId,"market.opportunity.estimate_linked",{estimateId});
}
export async function assertMarketAwardAllowed(client:PoolClient,w:string,estimateId:string,targetId:string|null=null){
 await marketLock(client,w);
 const result=await client.query(`SELECT o.stage,o.customer_id,r.lifecycle_status,cr.lifecycle_status AS customer_status
 FROM public.market_estimate_links l JOIN public.market_opportunities o ON (o.workspace_id,o.record_id)=(l.workspace_id,l.opportunity_id)
 JOIN public.opossum_records r ON (r.workspace_id,r.id)=(o.workspace_id,o.record_id)
 JOIN public.opossum_records cr ON (cr.workspace_id,cr.id)=(o.workspace_id,o.customer_id)
 WHERE l.workspace_id=$1 AND l.estimate_id=$2`,[w,estimateId]);
 const row=result.rows[0];
 if(row&&(row.stage==="lost"||row.lifecycle_status!=="active"||row.customer_status!=="active"))throw new MarketError(409,"Restore the customer and reopen the Market opportunity before awarding this estimate.");
 if(row&&targetId&&(await client.query(`SELECT 1 FROM public.estimate_awards a JOIN public.market_estimate_links l ON (l.workspace_id,l.estimate_id)=(a.workspace_id,a.estimate_id) JOIN public.market_opportunities o ON (o.workspace_id,o.record_id)=(l.workspace_id,l.opportunity_id) WHERE a.workspace_id=$1 AND a.project_id=$2 AND o.customer_id<>$3`,[w,targetId,row.customer_id])).rowCount)throw new MarketError(409,"This project belongs to another Market customer.");
}
