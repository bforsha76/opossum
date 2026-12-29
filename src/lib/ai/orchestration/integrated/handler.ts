import "server-only";
import {IntegratedError,parseCommand} from "./contracts";
import type {Code,Command} from "./contracts";
import {INTEGRATED_ORIGIN} from "./target";

const headers={"Cache-Control":"private, no-store, max-age=0","X-Content-Type-Options":"nosniff","Vary":"Origin, Cookie"};
const status:Record<Code,number>={disabled:404,method_not_allowed:405,origin_denied:403,invalid_request:400,unauthenticated:401,denied:403,conflict:409,constraint_denied:409,unavailable:503};
const fail=(code:Code)=>Response.json({version:1,error:{code}},{status:status[code],headers});
type Dependencies=Readonly<{enabled:()=>boolean;execute:(cmd:Command)=>Promise<Readonly<Record<string,unknown>>>}>;
export async function readCommand(req:Request):Promise<Command>{
 if(req.headers.get("content-type")!=="application/json"||req.headers.get("content-encoding")!==null||
  new URL(req.url).search||new URL(req.url).hash)throw new IntegratedError("invalid_request");
 const len=req.headers.get("content-length");
 if(len!==null&&(!/^[0-9]{1,4}$/.test(len)||Number(len)<1||Number(len)>1024))throw new IntegratedError("invalid_request");
 if(!req.body)throw new IntegratedError("invalid_request");
 const reader=req.body.getReader();let timer:ReturnType<typeof setTimeout>|undefined;
 const parts:Uint8Array[]=[];let total=0;
 const timeout=new Promise<null>(resolve=>{timer=setTimeout(()=>resolve(null),2000);});
 try{
  while(true){
   const r=await Promise.race([reader.read(),timeout]);
   if(!r)throw new IntegratedError("invalid_request");if(r.done)break;
   total+=r.value.byteLength;if(total>1024)throw new IntegratedError("invalid_request");parts.push(r.value);
  }
  if(!total||(len!==null&&Number(len)!==total))throw new IntegratedError("invalid_request");
  try{return parseCommand(JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(parts))));}catch{throw new IntegratedError("invalid_request");}
 }finally{
  if(timer)clearTimeout(timer);void reader.cancel().catch(()=>{});reader.releaseLock();
 }
}
export async function handleIntegrated(request:Request,deps:Dependencies):Promise<Response>{
 try{
  if(!deps.enabled())return fail("disabled");
  if(request.method!=="POST")return fail("method_not_allowed");
  // Next dev can normalize its internal Request URL to localhost. Trust
  // neither that internal URL nor any alternate external Host/Origin.
  if(request.headers.get("origin")!==INTEGRATED_ORIGIN||request.headers.get("host")!=="127.0.0.1:3018")return fail("origin_denied");
  const cmd=await readCommand(request);
  return Response.json({version:1,mode:"isolated_synthetic_execution",result:await deps.execute(cmd)},{status:200,headers});
 }catch(e){return fail(e instanceof IntegratedError?e.code:"unavailable");}
}
