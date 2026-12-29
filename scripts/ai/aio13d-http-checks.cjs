"use strict";
const assert=require("node:assert/strict"),crypto=require("node:crypto"),cp=require("node:child_process"),path=require("node:path");
const ORIGIN="http://127.0.0.1:3018",ROUTE="/api/ai/orchestration/integrated-execution";
const uuid=()=>crypto.randomUUID(),pause=ms=>new Promise(r=>setTimeout(r,ms));
const hash=s=>crypto.createHash("sha256").update(s).digest("hex");
async function mintCookies(c,f){
 const out={};
 for(const [name,a] of Object.entries(f.actors)){
  const session=uuid(),token=crypto.randomBytes(32).toString("base64url");
  await c.query("INSERT INTO public.user_sessions(id,user_id,token_hash,created_at,expires_at) VALUES($1,$2,$3,clock_timestamp()-interval '3 hours',clock_timestamp()+interval '2 hours')",[session,a.id,hash(token)]);
  out[name]={id:a.id,session,token};
 }
 for(const name of ["expired","revoked"]){
  const session=uuid(),token=crypto.randomBytes(32).toString("base64url"),id=out.owner.id;
  await c.query("INSERT INTO public.user_sessions(id,user_id,token_hash,created_at,expires_at,revoked_at) VALUES($1,$2,$3,clock_timestamp()-interval '3 hours',clock_timestamp()+$4::interval,CASE WHEN $5::boolean THEN clock_timestamp() ELSE NULL END)",[session,id,hash(token),name==="expired"?"-1 hour":"2 hours",name==="revoked"]);
  out[name]={id,session,token};
 }
 return out;
}
function cookie(actor,workspace,session=actor.session){return "opossum_session="+actor.token+"; opossum_active_workspace="+session+"."+workspace;}
async function post(code,{actor,workspace,session,cookies,origin=ORIGIN,body={version:1,action:"meter"},query="",contentType="application/json",raw}={}){
 const headers={};if(origin!==null)headers.Origin=origin;if(contentType!==null)headers["Content-Type"]=contentType;
 if(cookies)headers.Cookie=cookies;else if(actor)headers.Cookie=cookie(actor,workspace,session);
 const r=await fetch(ORIGIN+ROUTE+query,{method:"POST",headers,body:raw??JSON.stringify(body),redirect:"manual",signal:AbortSignal.timeout(90000)});
 const content=await r.text();
 // Only bounded factual errors in transcript, never bodies or cookie details.
 if(r.status!==code){console.log("HTTP status mismatch: expected "+code+", received "+r.status);throw new Error("HTTP_STATUS_MISMATCH");}
 assert.equal(r.headers.get("cache-control"),"private, no-store, max-age=0");assert.equal(r.headers.get("x-content-type-options"),"nosniff");
 const result=JSON.parse(content);
 if(code===200){assert.deepEqual(Object.keys(result).sort(),["mode","result","version"]);assert.equal(result.version,1);assert.equal(result.mode,"isolated_synthetic_execution");return result.result;}
 assert.deepEqual(Object.keys(result).sort(),["error","version"]);assert.equal(result.version,1);assert.deepEqual(Object.keys(result.error),["code"]);
 assert(["disabled","method_not_allowed","origin_denied","invalid_request","unauthenticated","denied","conflict","constraint_denied","unavailable"].includes(result.error.code));
 return result.error.code;
}
function restrictedUrl(role,password,db){
 assert(/^opossum_aio13b_db_[0-9a-f]{12}$/.test(db)&&new RegExp("^opossum_aio13b_"+db.slice(-12)+"_[abwvxe]$").test(role)&&/^[a-f0-9]{64}$/.test(password));
 return "postgresql://"+role+":"+password+"@127.0.0.1:5432/"+db;
}
async function childWorker({root,env,roles,passwords,db,key="w",mode="once"}){
 assert(["w","v","x","e"].includes(key)&&["once","interrupt_after_begin","recover_only"].includes(mode));
 const wire=Buffer.from(JSON.stringify({database:db,url:restrictedUrl(roles[key],passwords[key],db),mode}),"utf8").toString("base64");
 // Every invocation is an owned, distinct process. Only the restricted
 // worker password goes over stdin; output never contains the URL or token.
 return new Promise((resolve,reject)=>{
  const child=cp.spawn(process.execPath,["--conditions=react-server","--import","tsx",path.join(root,"scripts/ai/aio13d-worker.ts"),"--isolated-fixture-worker"],{cwd:root,env,stdio:["pipe","pipe","pipe"],windowsHide:true});
  let output="",failed=false,timedOut=false;
  child.stdout.on("data",b=>{output+=b.toString();if(output.length>8192){failed=true;child.kill();}});
  child.stderr.on("data",()=>{/* intentionally not emitted */});
  child.stdin.on("error",()=>{failed=true;});child.on("error",()=>{failed=true;});
  const timer=setTimeout(()=>{timedOut=true;child.kill();},60000);
  child.on("close",code=>{
   clearTimeout(timer);
   try{
    assert(!failed&&!timedOut&&code===0);
    const lines=output.trim().split(/\r?\n/).filter(s=>s.startsWith("AIO13D_WORKER_PASS "));assert.equal(lines.length,1);
    const r=JSON.parse(lines[0].slice("AIO13D_WORKER_PASS ".length));
    assert.deepEqual(Object.keys(r).sort(),["liveProviderCalls","processed","status"]);
    assert.equal(r.liveProviderCalls,0);assert([0,1].includes(r.processed));assert(["completed","reconciliation_required","idle","interrupted","recovered"].includes(r.status));
    resolve(r);
   }catch{reject(new Error("WORKER_RECEIPT_INVALID"));}
  });
  child.stdin.end(wire);
 });
}
async function exerciseHttp({owner,f,actors,check,runWorker}){
 const {w,z}=f,{admin,owner:approver,reviewer,viewer,foreign,other,expired,revoked}=actors;
 const run=(actor,action,fields={},code=200)=>post(code,{actor,workspace:w,body:{version:1,action,...fields}});
 const meter=()=>run(admin,"meter");
 const propose=(id,fixture="success")=>run(admin,"propose",{executionId:id,fixture});
 const decide=(id,decision="approve")=>run(approver,"decide",{executionId:id,decision});
 const status=id=>run(admin,"status",{executionId:id});
 const revoke=id=>run(approver,"revoke",{executionId:id});
 const reconcile=(id,resolution)=>run(reviewer,"reconcile",{executionId:id,resolution});
 const approve=async(fixture="success")=>{const id=uuid();await propose(id,fixture);await decide(id);return id;};
 const pair=(r,j,m,h,s)=>{assert.equal(r.jobStatus,j);assert.equal(r.meterStatus,m);assert.equal(r.heldMicrounits,h===null?null:String(h));assert.equal(r.settledMicrounits,s===null?null:String(s));assert.equal(r.liveDispatchAllowed,false);assert.equal(r.syntheticOnly,true);};
 const worker=async(expected,key="w",mode="once")=>{const r=await runWorker(key,mode);assert.equal(r.status,expected);assert.equal(r.processed,["completed","reconciliation_required"].includes(expected)?1:0);};
 let good,bad,interrupted;
 await check("No cookie, malformed cookie and fabricated token denied on actual HTTP route",async()=>{
  assert.equal(await post(401), "unauthenticated");await post(401,{cookies:"opossum_session=bad; opossum_active_workspace="+admin.session+"."+w});
  await post(403,{actor:{...admin,token:crypto.randomBytes(32).toString("base64url")},workspace:w});
 });
 await check("Explicit selection, session binding, active membership and synthetic identity enforced",async()=>{
  await post(403,{cookies:"opossum_session="+admin.token});await post(403,{actor:admin,workspace:w,session:approver.session});await post(403,{actor:admin,workspace:z});
  await post(403,{actor:viewer,workspace:w});await post(403,{actor:foreign,workspace:w});await post(403,{actor:foreign,workspace:z});
  await post(403,{actor:other,workspace:w});await post(403,{actor:expired,workspace:w});await post(403,{actor:revoked,workspace:w});
  assert.equal((await meter()).attemptCount,"0");
 });
 await check("Cross-origin, query authority, oversized/malformed body and arbitrary provider payload rejected",async()=>{
  const a={actor:admin,workspace:w};await post(403,{...a,origin:null});await post(403,{...a,origin:"http://example.invalid"});
  await post(400,{...a,query:"?workspaceId="+w});await post(400,{...a,body:{version:1,action:"meter",workspaceId:w}});
  await post(400,{...a,body:{version:1,action:"propose",executionId:uuid(),fixture:"success",provider:"groq",prompt:"fixture"}});
  await post(400,{...a,raw:"{",contentType:"application/json"});await post(400,{...a,body:{version:1,action:"meter",text:"x".repeat(2000)}});
  const r=await fetch(ORIGIN+ROUTE,{method:"GET",redirect:"manual",signal:AbortSignal.timeout(90000)});assert.equal(r.status,405);await r.body?.cancel();
 });
 await check("Pending proposal replay is stable; no approval or hold; worker is idle",async()=>{
  good=uuid();const p=await propose(good);pair(p,null,null,null,null);assert.equal(p.decision,"pending");assert.deepEqual(await propose(good),p);
  await run(admin,"propose",{executionId:good,fixture:"ambiguous"},409);
  await run(admin,"decide",{executionId:good,decision:"approve"},403);
  const self=uuid();await run(approver,"propose",{executionId:self,fixture:"success"});await run(approver,"decide",{executionId:self,decision:"approve"},403);
  await worker("idle");assert.equal((await meter()).attemptCount,"0");
 });
 await check("Independent owner denial is immutable and creates no job or reservation",async()=>{
  const id=uuid();await propose(id);const d=await decide(id,"deny");assert.equal(d.decision,"deny");pair(d,null,null,null,null);
  assert.deepEqual(await decide(id,"deny"),d);await run(approver,"decide",{executionId:id,decision:"approve"},409);assert.equal((await meter()).heldMicrounits,"0");
 });
 await check("Independent approval atomically enqueues and reserves exactly 125; replay is not a new charge",async()=>{
  const a=await decide(good);pair(a,"queued","reserved",125,0);assert.deepEqual(await decide(good),a);
  assert.equal((await meter()).heldMicrounits,"125");assert.equal((await meter()).attemptCount,"1");
 });
 await check("Separate restricted worker completes approved fixture; HTTP status and meter agree on 50",async()=>{
  await pause(1300);await worker("completed");pair(await status(good),"completed","settled",0,50);assert.equal((await meter()).settledMicrounits,"50");assert.equal((await meter()).heldMicrounits,"0");
  await worker("idle");assert.equal((await meter()).attemptCount,"1");await run(approver,"decide",{executionId:good,decision:"deny"},409);
 });
 await check("Ambiguous result is never retried; only third owner reconciles no charge",async()=>{
  bad=await approve("ambiguous");await pause(1300);await worker("reconciliation_required","v");pair(await status(bad),"reconciliation_required","reconciliation_required",125,0);
  await worker("idle");await run(admin,"reconcile",{executionId:bad,resolution:"confirmed_no_charge"},403);await run(approver,"reconcile",{executionId:bad,resolution:"confirmed_no_charge"},403);
  const p=await reconcile(bad,"confirmed_no_charge");pair(p,"failed","released",0,0);assert.deepEqual(await reconcile(bad,"confirmed_no_charge"),p);await run(reviewer,"reconcile",{executionId:bad,resolution:"reported_completed"},409);
 });
 await check("Approved job revoked before dispatch releases hold and is never claimed",async()=>{
  const id=await approve();pair(await revoke(id),"cancelled","released",0,0);await pause(1300);await worker("idle");assert.equal((await meter()).heldMicrounits,"0");
 });
 await check("Actual worker process exits after begin; separate process recovers expired lease with hold intact",async()=>{
  interrupted=await approve();await pause(1300);await worker("interrupted","w","interrupt_after_begin");pair(await status(interrupted),"running","inflight",125,0);
  await pause(10500);await worker("recovered","v","recover_only");pair(await status(interrupted),"reconciliation_required","reconciliation_required",125,0);
  await worker("idle","w");assert.equal((await meter()).heldMicrounits,"125");
  pair(await reconcile(interrupted,"reported_completed"),"completed","settled",0,50);assert.equal((await meter()).settledMicrounits,"100");
 });
 await check("Approver demotion after approval prevents dispatch on next worker process",async()=>{
  const id=await approve();await owner.query("UPDATE public.workspace_members SET role='admin' WHERE workspace_id=$1 AND user_id=$2",[w,approver.id]);
  try{await pause(1300);await worker("recovered","v","recover_only");pair(await status(id),"cancelled","released",0,0);await worker("idle");}
  finally{await owner.query("UPDATE public.workspace_members SET role='owner' WHERE workspace_id=$1 AND user_id=$2",[w,approver.id]);}
 });
 await check("Concurrent HTTP approval replay and concurrent worker processes do not duplicate attempts",async()=>{
  const a=uuid(),b=uuid();await propose(a);await propose(b);
  const [first,second]=await Promise.all([decide(a),decide(a)]);assert.deepEqual(first,second);await decide(b);assert.equal((await meter()).heldMicrounits,"250");
  await pause(1300);await Promise.all([worker("completed","w"),worker("completed","v")]);pair(await status(a),"completed","settled",0,50);pair(await status(b),"completed","settled",0,50);assert.equal((await meter()).settledMicrounits,"200");
 });
 await check("Budget exhaustion through authenticated API rolls back approval, job and attempt atomically",async()=>{
  const ids=[];for(let i=0;i<6;i++)ids.push(await approve());assert.equal((await meter()).heldMicrounits,"750");
  const denied=uuid();await propose(denied);assert.equal(await run(approver,"decide",{executionId:denied,decision:"approve"},409),"constraint_denied");
  const p=await status(denied);assert.equal(p.decision,"pending");pair(p,null,null,null,null);
  for(const id of ids)pair(await revoke(id),"cancelled","released",0,0);
 });
 await check("Final API totals, immutable paired history and tenant separation reconcile exactly",async()=>{
  const m=await meter();assert.equal(m.attemptCount,"13");assert.equal(m.heldMicrounits,"0");assert.equal(m.settledMicrounits,"200");assert.equal(m.availableMicrounits,"800");assert.equal(m.unresolvedCount,"0");
  const rows=(await owner.query("SELECT j.status js,a.status ms,j.revision::int jr,a.revision::int ar,(SELECT count(*)::int FROM public.ai_job_events e WHERE e.workspace_id=j.workspace_id AND e.job_id=j.job_id) jc,(SELECT count(*)::int FROM public.ai_meter_events e WHERE e.workspace_id=a.workspace_id AND e.attempt_id=a.attempt_id) ac FROM ai_runtime.execution_proposals p JOIN ai_runtime.execution_decisions d USING(workspace_id,execution_id) JOIN public.ai_jobs j ON j.workspace_id=p.workspace_id AND j.job_id=p.execution_id JOIN public.ai_meter_attempts a ON a.workspace_id=p.workspace_id AND a.attempt_id=p.attempt_id WHERE d.decision='approve' AND p.workspace_id=$1",[w])).rows;
  assert.equal(rows.length,13);assert.equal(rows.filter(r=>r.js==="completed"&&r.ms==="settled").length,4);
  for(const r of rows){assert(r.jr===r.jc&&r.ar===r.ac);assert((r.js==="completed"&&r.ms==="settled")||(["cancelled","failed"].includes(r.js)&&r.ms==="released"));}
  const foreignCount=(await owner.query("SELECT count(*)::int n FROM public.ai_meter_attempts WHERE workspace_id=$1",[z])).rows[0].n;assert.equal(foreignCount,0);
  await post(403,{actor:foreign,workspace:z,body:{version:1,action:"status",executionId:good}});
 });
}
module.exports={ORIGIN,ROUTE,mintCookies,cookie,post,restrictedUrl,childWorker,exerciseHttp};
