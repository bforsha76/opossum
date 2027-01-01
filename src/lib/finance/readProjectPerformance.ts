// FIN.4C candidate. Internal server read service only, not a route.
// FIN.4D must construct scope through authenticated read context; no client role trust.
import {calculateProjectPerformance,type ProjectPerformanceInput} from './projectPerformance';
import * as Q from './projectPerformanceQueries';
export interface PerformanceClient {query(sql:string,values:unknown[]):Promise<{rows:unknown[]}>}
export type PerformanceScope=Readonly<{workspaceId:string;role:'owner'|'admin'}>;
export type RegisterRequest={limit:number;after:string|null};
export class PerformanceReadError extends Error {
 readonly code:'READ_CONTEXT_REQUIRED'|'INVALID_SOURCE_RESULT'|'SOURCE_UNAVAILABLE'|'SOURCE_LIMIT_EXCEEDED'|'PROJECT_NOT_FOUND';
 constructor(code:PerformanceReadError['code']){super(code);this.code=code;this.name='PerformanceReadError'}
}
const fail=(code:PerformanceReadError['code']='INVALID_SOURCE_RESULT'):never=>{throw new PerformanceReadError(code)};
type Row=Record<string,unknown>;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function obj(x:unknown):Row{if(!x||typeof x!=='object'||Array.isArray(x))return fail();return x as Row}
function exact(x:unknown,keys:string[]):Row{const v=obj(x);if(Object.keys(v).length!==keys.length||keys.some(k=>!Object.hasOwn(v,k)))return fail();return v}
function id(x:unknown):string{if(typeof x!=='string'||!uuid.test(x))return fail();return x}
function str(x:unknown,max=200):string{if(typeof x!=='string'||x.length>max)return fail();return x}
function nullable(x:unknown,max=200):string|null{return x===null?null:str(x,max)}
function bool(x:unknown):boolean{if(typeof x!=='boolean')return fail();return x}
function scope(s:PerformanceScope){if(!s||typeof s.workspaceId!=='string'||!uuid.test(s.workspaceId)||!['owner','admin'].includes(s.role))return fail('READ_CONTEXT_REQUIRED');return s.workspaceId}
async function rows(c:PerformanceClient,sql:string,values:unknown[],max:number):Promise<Row[]>{
 let result:{rows:unknown[]};try{result=await c.query(sql,values)}catch{return fail('SOURCE_UNAVAILABLE')}
 if(!result||!Array.isArray(result.rows))return fail();
 if(result.rows.length>max)return fail('SOURCE_LIMIT_EXCEEDED');
 return result.rows.map(obj)
}
async function snapshot(c:PerformanceClient):Promise<string>{
 const r=await rows(c,Q.SNAPSHOT,[],1);if(r.length!==1)return fail('READ_CONTEXT_REQUIRED');
 const x=exact(r[0],['asOf','readOnly','isolation']);
 if(x.readOnly!=='on'||x.isolation!=='repeatable read')return fail('READ_CONTEXT_REQUIRED');
 const t=str(x.asOf,27);if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(t))return fail();const ms=t.slice(0,23)+'Z',d=new Date(ms);if(!Number.isFinite(d.getTime())||d.toISOString()!==ms)return fail();return t
}
type Project={workspaceId:string;projectId:string;reference:string;name:string;status:string;recordedValue:string|null};
function project(x:Row,w:string):Project{
 const v=exact(x,['workspaceId','projectId','reference','name','status','recordedValue']);
 if(id(v.workspaceId)!==w)return fail();
 return {workspaceId:w,projectId:id(v.projectId),reference:str(v.reference,30),name:str(v.name,200),status:str(v.status,30),recordedValue:nullable(v.recordedValue,60)}
}
type Input=ProjectPerformanceInput;
type Award=Input['awards']['rows'][number];type Change=Input['changes']['rows'][number];type Issue=Input['issues']['rows'][number];
type Return=Issue['returns'][number];type Movement=Issue['movement'];type Shift=Input['shifts']['rows'][number];type Rate=Input['rates']['rows'][number];type PO=Input['purchasing']['rows'][number];
type Bucket={project:Project;awards:Award[];changes:Change[];issues:Issue[];shifts:Shift[];purchasing:PO[];issueById:Map<string,Issue>;shiftById:Map<string,Shift>};
function unique<T>(m:Map<string,T>,k:string,v:T){if(m.has(k))return fail();m.set(k,v)}
function movement(x:unknown):Movement{
 // Missing joined movement is an inconsistent source, not silently absent evidence.
 const v=exact(x,['id','workspaceId','itemId','unitId','kind','quantityChange','reversed']);
 return {id:id(v.id),workspaceId:id(v.workspaceId),itemId:id(v.itemId),unitId:id(v.unitId),kind:str(v.kind,20),quantityChange:str(v.quantityChange,60),reversed:bool(v.reversed)}
}
async function collect(c:PerformanceClient,w:string,projects:Project[],asOf:string,detail:boolean){
 const map=new Map<string,Bucket>();
 for(const p of projects)unique(map,p.projectId,{project:p,awards:[],changes:[],issues:[],shifts:[],purchasing:[],issueById:new Map(),shiftById:new Map()});
 if(!projects.length)return [];
 const ids=projects.map(p=>p.projectId),params=[w,ids],load=(sql:string)=>rows(c,sql,params,2000);
 function bound(v:Row){const workspaceId=id(v.workspaceId),projectId=id(v.projectId),b=map.get(projectId);if(workspaceId!==w||!b)return fail();return {b,scope:{workspaceId,projectId}}}
 for(const raw of await load(Q.AWARDS)){const v=exact(raw,['workspaceId','projectId','estimateId','revision','snapshot']),{b,scope}=bound(v);b.awards.push({...scope,estimateId:id(v.estimateId),revision:str(v.revision,20),snapshot:v.snapshot})}
 for(const raw of await load(Q.CHANGES)){const v=exact(raw,['workspaceId','projectId','num','seq','state','materials','labor','otherCost','markup','price']),{b,scope}=bound(v);b.changes.push({...scope,num:str(v.num,10),seq:str(v.seq,10),state:str(v.state,20),materials:str(v.materials,60),labor:str(v.labor,60),otherCost:str(v.otherCost,60),markup:str(v.markup,60),price:str(v.price,60)})}
 for(const raw of await load(Q.ISSUES)){const v=exact(raw,['workspaceId','projectId','id','reservationId','itemId','unitId','quantity','unitCost','movement']),{b,scope}=bound(v);
  const i:Issue={...scope,id:id(v.id),reservationId:id(v.reservationId),itemId:id(v.itemId),unitId:id(v.unitId),quantity:str(v.quantity,60),unitCost:nullable(v.unitCost,60),movement:movement(v.movement),returns:[]};unique(b.issueById,i.id,i);b.issues.push(i)}
 for(const raw of await load(Q.RETURNS)){const v=exact(raw,['workspaceId','projectId','id','issueId','quantity','movement']),{b,scope}=bound(v),issueId=id(v.issueId),i=b.issueById.get(issueId);if(!i)return fail();const r:Return={...scope,id:id(v.id),issueId,quantity:str(v.quantity,60),movement:movement(v.movement)};i.returns.push(r)}
 for(const raw of await load(Q.SHIFTS)){const v=exact(raw,['workspaceId','projectId','id','clockIn','clockOut','reviewedAt']),{b,scope}=bound(v);const s:Shift={...scope,id:id(v.id),clockIn:str(v.clockIn,27),clockOut:nullable(v.clockOut,27),reviewedAt:nullable(v.reviewedAt,27),allocations:[]};unique(b.shiftById,s.id,s);b.shifts.push(s)}
 for(const raw of await load(Q.ALLOCATIONS)){const v=exact(raw,['workspaceId','projectId','shiftId','process','seconds']),{b}=bound(v),s=b.shiftById.get(id(v.shiftId));if(!s)return fail();s.allocations.push({process:str(v.process,150),seconds:str(v.seconds,20)})}
 const rates:Rate[]=[];
 for(const raw of await rows(c,Q.RATES,[w],2000)){const v=exact(raw,['workspaceId','version','hourlyRate','effectiveAt']);if(id(v.workspaceId)!==w)return fail();rates.push({workspaceId:w,version:str(v.version,20),hourlyRate:str(v.hourlyRate,60),effectiveAt:str(v.effectiveAt,27)})}
 for(const raw of await load(Q.PURCHASES)){const v=exact(raw,['workspaceId','projectId','orderId','itemId','status','ordered','cancelled','orderedQuantity','receivedQuantity','unitCost','headerProjectId','jobProjectIds']),{b,scope}=bound(v);
  if(!Array.isArray(v.jobProjectIds))return fail();if(v.jobProjectIds.length>2000)return fail('SOURCE_LIMIT_EXCEEDED');
  b.purchasing.push({...scope,orderId:id(v.orderId),itemId:id(v.itemId),status:str(v.status,20),ordered:bool(v.ordered),cancelled:bool(v.cancelled),orderedQuantity:str(v.orderedQuantity,60),receivedQuantity:str(v.receivedQuantity,60),unitCost:nullable(v.unitCost,60),headerProjectId:v.headerProjectId===null?null:id(v.headerProjectId),jobProjectIds:v.jobProjectIds.map(id)})}
 const result=[];
 const src=<T>(rows:T[])=>({complete:true,rows});
 for(const b of map.values()){
  const p=b.project;let performance:ReturnType<typeof calculateProjectPerformance>;
  try{performance=calculateProjectPerformance({scope:{workspaceId:w,projectId:p.projectId},asOf,project:p,awards:src(b.awards),changes:src(b.changes),issues:src(b.issues),shifts:src(b.shifts),rates:src(rates),purchasing:src(b.purchasing)})}catch{return fail()}
  // Safe evidence *references*, not raw snapshots, labor punches, users or foreign job tags.
  const evidence=detail?{awards:b.awards.map(a=>({estimateId:a.estimateId,revision:a.revision})),changes:b.changes.filter(c=>c.state==='approved'||c.state==='implemented').map(c=>({num:c.num,seq:c.seq,state:c.state})),
   material:b.issues.map(i=>({issueId:i.id,reservationId:i.reservationId,returnIds:i.returns.map(r=>r.id)})),purchasing:b.purchasing.map(p=>({orderId:p.orderId,itemId:p.itemId})),labor:{reviewedRecordedShiftCount:b.shifts.filter(s=>s.clockOut!==null&&s.reviewedAt!==null).length}}:undefined;
  result.push({project:{id:p.projectId,reference:p.reference,name:p.name,status:p.status},performance,...(detail?{evidence}:{})})
 }
 return result
}
export async function readProjectRegister(c:PerformanceClient,s:PerformanceScope,req:RegisterRequest){
 const w=scope(s);if(!req||!Number.isInteger(req.limit)||req.limit<1||req.limit>10||(req.after!==null&&(typeof req.after!=='string'||!uuid.test(req.after))))return fail('READ_CONTEXT_REQUIRED');
 const asOf=await snapshot(c),raw=await rows(c,Q.PROJECT_PAGE,[w,req.after,req.limit+1],req.limit+1),projects=raw.map(x=>project(x,w));
 let prev=req.after;for(const p of projects){if(prev!==null&&p.projectId<=prev)return fail();prev=p.projectId}
 const more=projects.length>req.limit,page=projects.slice(0,req.limit);
 return {contractVersion:'1' as const,workspaceId:w,asOf,mode:'operational_read_only' as const,items:await collect(c,w,page,asOf,false),nextCursor:more?page[page.length-1].projectId:null}
}
export async function readProjectDetail(c:PerformanceClient,s:PerformanceScope,projectId:string){
 const w=scope(s);if(typeof projectId!=='string'||!uuid.test(projectId))return fail('READ_CONTEXT_REQUIRED');
 const asOf=await snapshot(c),raw=await rows(c,Q.PROJECT_DETAIL,[w,projectId],2);
 if(raw.length===0)return fail('PROJECT_NOT_FOUND');if(raw.length!==1)return fail();const p=project(raw[0],w);if(p.projectId!==projectId)return fail();
 const result=await collect(c,w,[p],asOf,true);
 return {contractVersion:'1' as const,workspaceId:w,asOf,mode:'operational_read_only' as const,item:result[0]}
}
