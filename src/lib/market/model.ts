export const stages=["lead","qualified","estimating","proposal","negotiation","won","lost"] as const;
export type Stage=typeof stages[number];
export const stageNames:Record<Stage,string>={lead:"Lead",qualified:"Qualified",estimating:"Estimating",proposal:"Proposal submitted",negotiation:"Negotiation",won:"Won",lost:"Lost"};
export type MarketKind="customer"|"contact"|"opportunity"|"activity";
export type Base={id:string;revision:number;archived:boolean;createdAt:string};
export type Customer=Base&{name:string;kind:"company"|"individual";email:string;phone:string;address:string;notes:string};
export type Contact=Base&{customerId:string;name:string;title:string;email:string;phone:string};
export type Opportunity=Base&{customerId:string;contactId:string|null;title:string;stage:Stage;amount:string;probability:number;expectedClose:string|null;source:string;notes:string;estimateId:string|null;estimateTitle:string|null;estimateStatus:string|null;estimateActive:boolean;estimatePrice:string|null;projectId:string|null;projectName:string|null;projectActive:boolean;awardPrice:string|null};
export type Activity=Base&{customerId:string;opportunityId:string|null;kind:"follow_up"|"email"|"call"|"meeting"|"note";title:string;notes:string;date:string;assignedUserId:string|null;assignee:string|null;completedAt:string|null};
export type MarketData={customers:Customer[];contacts:Contact[];opportunities:Opportunity[];activities:Activity[];members:{id:string;name:string}[]};
export type MarketSeed={id:string;title:string;customerName:string;customerAddress:string};
export const marketRoles=["owner","admin","manager"] as const;
export const marketReaders=[...marketRoles,"member","viewer"] as const;
export function validId(value:unknown):value is string{return typeof value==="string"&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);}
export function validDate(value:unknown):value is string{
  return typeof value==="string"&&/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value+"T00:00:00Z").toISOString().slice(0,10)===value;
}
export function pipelineMetrics(data:MarketData,today:string){
 const customers=new Set(data.customers.filter(c=>!c.archived).map(c=>c.id));
 const opps=data.opportunities.filter(o=>!o.archived&&customers.has(o.customerId));
 const open=opps.filter(o=>o.stage!=="won"&&o.stage!=="lost");
 const followups=data.activities.filter(a=>!a.archived&&customers.has(a.customerId)&&a.kind==="follow_up"&&!a.completedAt&&(!a.opportunityId||opps.some(o=>o.id===a.opportunityId)));
 return {customers:customers.size,open:open.length,value:open.reduce((s,o)=>s+Number(o.amount),0),
 weighted:open.reduce((s,o)=>s+Number(o.amount)*o.probability/100,0),
 won:opps.filter(o=>o.stage==="won").length,followups:followups.filter(a=>a.date<=today).length};
}
