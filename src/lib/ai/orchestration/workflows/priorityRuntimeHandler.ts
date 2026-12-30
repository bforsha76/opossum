import "server-only";
import {parsePriorityCommand,parseRuntimeProjection} from "./priorityRuntimeContract";
import type {PriorityCommand} from "./priorityRuntimeContract";
import {AiContextError} from "../context/contracts";
const headers={"Cache-Control":"private, no-store, max-age=0","X-Content-Type-Options":"nosniff","Vary":"Origin, Cookie"};
const fail=(status:number,code:string)=>Response.json({version:1,error:{code}},{status,headers});
type Deps=Readonly<{enabled:()=>boolean;originAllowed:(o:string|null)=>boolean;execute:(c:PriorityCommand)=>Promise<unknown>}>;
async function read(request:Request):Promise<unknown>{
  if(!request.body)throw Error("invalid_body");
  const reader=request.body.getReader(),parts:Uint8Array[]=[];let n=0,timer:ReturnType<typeof setTimeout>|undefined;
  try{
    const deadline=new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error("body_timeout")),2000);});
    for(;;){const r=await Promise.race([reader.read(),deadline]);if(r.done)break;n+=r.value.byteLength;if(n>512)throw Error("body_limit");parts.push(r.value);}
    const data=new Uint8Array(n);let off=0;for(const p of parts){data.set(p,off);off+=p.length;}
    return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(data));
  }finally{if(timer)clearTimeout(timer);void reader.cancel().catch(()=>{});reader.releaseLock();}
}
export async function handlePriorityRuntime(request:Request,deps:Deps){
  try{
    if(!deps.enabled())return fail(404,"disabled");
    if(request.method!=="POST")return fail(405,"method_not_allowed");
    if(!deps.originAllowed(request.headers.get("origin")))return fail(403,"origin_denied");
    const url=new URL(request.url),len=request.headers.get("content-length");
    if(url.search||url.hash||request.headers.has("content-encoding")||!/^application\/json(?:;\s*charset=utf-8)?$/i.test(request.headers.get("content-type")??"")||
      (len!==null&&(!/^\d+$/.test(len)||Number(len)>512)))return fail(400,"invalid_request");
    let command:PriorityCommand|null;
    try{command=parsePriorityCommand(await read(request));}catch{return fail(400,"invalid_request");}
    if(!command)return fail(400,"invalid_request");
    const result=parseRuntimeProjection(await deps.execute(command),command);
    if(!result)return fail(503,"unavailable");
    return Response.json({version:1,result},{status:200,headers});
  }catch(e){
    if(e instanceof AiContextError&&e.code==="unauthenticated")return fail(401,"unauthenticated");
    if(e instanceof AiContextError&&e.code==="denied")return fail(403,"denied");
    return fail(503,"unavailable");
  }
}
