"use strict";
// Browser regression of the actual component with a fictional, in-memory API.
// Never loads .env.local, application auth, or a PostgreSQL driver.
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),http=require("node:http");
const {randomUUID}=require("node:crypto");
const ts=require("typescript");
let chromium;
try{({chromium}=require("playwright"));}catch(e){if(e.code!=="MODULE_NOT_FOUND")throw e;({chromium}=require("@playwright/test"));}
const root=path.resolve(__dirname,"..");
const workspaceId=randomUUID(),projectId=randomUUID(),otherProject=randomUUID(),actorId=randomUUID();
const scope={workspaceId,projectId};
const metadata={title:"Reception elevation",discipline:"Millwork",application:"AutoCAD",units:"mm",fileRef:"qa/drawing",fileVersion:"v1",sha256:"a".repeat(64)};
const now="2026-12-01T12:00:00.000Z";

// This small fixture-only CommonJS loader packages installed React and the actual
// client component, without importing server-only code or starting OPOSSUM.
function bundle(){
 const modules=[],ids=new Map();
 function add(file,source){
  if(ids.has(file))return ids.get(file);
  const id=modules.length;ids.set(file,id);modules.push(null);
  const code=source??fs.readFileSync(file,"utf8");
  const deps={};
  for(const m of code.matchAll(/\brequire\(["']([^"']+)["']\)/g)){
   const name=m[1];assert(!name.startsWith("node:"),"Unexpected server module");
   deps[name]=add(require.resolve(name,{paths:[path.dirname(file),root]}));
  }
  modules[id]=[deps,code];return id;
 }
 const entry=path.join(root,"src/components/engineering/DrawingRegister.tsx");
 const source=ts.transpileModule(fs.readFileSync(entry,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
 const component=add(entry,source),react=add(require.resolve("react")),dom=add(require.resolve("react-dom/client"));
 return "const process={env:{NODE_ENV:'production'}};const modules=["+modules.map(([deps,code])=>"{deps:"+JSON.stringify(deps)+",fn:function(module,exports,require){\n"+code+"\n}}").join(",")+"];const cache={};function load(id){if(cache[id])return cache[id].exports;const m=cache[id]={exports:{}};modules[id].fn(m,m.exports,n=>{if(!(n in modules[id].deps))throw Error('Unexpected import '+n);return load(modules[id].deps[n]);});return m.exports;}const R=load("+react+"),D=load("+component+").default;load("+dom+").createRoot(document.getElementById('root')).render(R.createElement(R.Fragment,null,R.createElement(D,"+JSON.stringify({...scope,projectName:"Fixture project"})+"),R.createElement(D,"+JSON.stringify({workspaceId,projectId:otherProject,projectName:"Other project"})+")));";
}

async function run(){
 const drawings=new Map(),requests=new Map(),submitted=[];
 let canWrite=true,mode="",server,browser,readCount=0;
 const source=bundle();
 function fake(body){
  const current=drawings.get(body.drawingId);
  const previous=requests.get(body.requestId);
  if(previous){assert.deepEqual(body,previous.body);return {...scope,event:previous.event,replayed:true};}
  assert.equal(body.workspaceId,workspaceId);assert.equal(body.projectId,projectId);
  assert.equal(body.expectedEventNo,current?.drawing.eventNo??0);
  assert.equal(body.expectedRevisionNo,current?.drawing.revisionNo??0);
  const event={eventId:randomUUID(),drawingId:body.drawingId,drawingNumber:body.drawingNumber,eventNo:body.expectedEventNo+1,
   revisionNo:body.expectedRevisionNo+(["register","revise"].includes(body.operation)?1:0),operation:body.operation,
   metadata:body.metadata,reason:body.reason,actorId,recordedAt:now};
  const drawing={drawingId:body.drawingId,drawingNumber:body.drawingNumber,eventNo:event.eventNo,revisionNo:event.revisionNo,
   archived:body.operation==="archive",revisionId:body.metadata?event.eventId:current.drawing.revisionId,
   metadata:body.metadata??current.drawing.metadata,authorId:actorId,revisionAt:now};
  drawings.set(body.drawingId,{drawing,events:[event,...(current?.events??[])]});requests.set(body.requestId,{body,event});
  return {...scope,event,replayed:false};
 }
 const reply=(res,status,obj)=>{res.writeHead(status,{"Content-Type":"application/json","Cache-Control":"no-store"});res.end(JSON.stringify(obj));};
 server=http.createServer(async(req,res)=>{
  try{
   const url=new URL(req.url,"http://127.0.0.1");
   if(url.pathname==="/"){res.writeHead(200,{"Content-Type":"text/html"});res.end('<!doctype html><html><meta charset="utf-8"><title>Drawing QA</title><style>body{font:16px system-ui;background:#071525;color:#eef}dialog{width:min(95vw,900px);max-height:92vh;overflow:auto;background:#102942;color:white}input,textarea{display:block;width:95%}button{margin:3px}label{display:block}table{width:100%;text-align:left}</style><div id="root"></div><script src="/fixture.js"></script></html>');return;}
   if(url.pathname==="/fixture.js"){res.writeHead(200,{"Content-Type":"text/javascript"});res.end(source);return;}
   if(url.pathname!=="/api/engineering/drawings"){res.writeHead(404);res.end();return;}
   if(req.method==="POST"){
    let raw="";for await(const part of req)raw+=part;
    const body=JSON.parse(raw);submitted.push(body);
    if(mode==="conflict"){mode="";reply(res,409,{error:"conflict"});return;}
    const result=fake(body);
    if(mode==="lost"){mode="";reply(res,503,{error:"Simulated lost save response"});return;}
    reply(res,result.replayed?200:201,result);return;
   }
   readCount++;
   assert.equal(url.searchParams.get("workspaceId"),workspaceId);
   if(mode==="unavailable"){reply(res,503,{error:"unavailable"});return;}
   if(mode==="denied"){reply(res,403,{error:"denied"});return;}
   if(url.searchParams.get("projectId")===otherProject){reply(res,200,{workspaceId,projectId:otherProject,canWrite:false,drawings:[],nextCursor:null});return;}
   assert.equal(url.searchParams.get("projectId"),projectId);
   const id=url.searchParams.get("drawingId");
   if(id){
    const d=drawings.get(id);assert(d);
    const before=Number(url.searchParams.get("before")||Infinity);
    const all=d.events.filter(e=>e.eventNo<before);
    const events=all.slice(0,2);reply(res,200,{...scope,canWrite,drawing:d.drawing,events,nextCursor:all.length>2?String(events.at(-1).eventNo):null});
   }else{
    const after=url.searchParams.get("after")??"";
    const all=[...drawings.values()].map(d=>d.drawing).filter(d=>d.drawingNumber>after).sort((a,b)=>a.drawingNumber.localeCompare(b.drawingNumber));
    const page=all.slice(0,2);reply(res,200,{...scope,canWrite,drawings:page,nextCursor:all.length>2?page.at(-1).drawingNumber:null});
   }
  }catch(e){console.error(e);reply(res,500,{error:"fixture error"});}
 });
 try{
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  browser=await chromium.launch({headless:true,...(process.env.OPSM_QA_CHROMIUM?{executablePath:process.env.OPSM_QA_CHROMIUM}:{})});
  const page=await browser.newPage({viewport:{width:1200,height:900}});
  const failures=[];page.on("pageerror",e=>failures.push(e.message));
  page.on("dialog",d=>d.accept());
  await page.goto("http://127.0.0.1:"+server.address().port);
  const launch=page.getByRole("button",{name:"Drawing register",exact:true});
  await launch.first().waitFor();assert.equal(readCount,0,"Register must load lazily");
  const dialog=page.getByRole("dialog",{name:"Drawing register"});
  const btn=name=>dialog.getByRole("button",{name,exact:true});
  const visible=async text=>{await dialog.getByText(text,{exact:true}).first().waitFor({state:"visible"});};
  const idle=async()=>{await dialog.getByText("Working…",{exact:true}).waitFor({state:"hidden"});};
  async function input(label,value){await dialog.getByLabel(label,{exact:true}).fill(value);}
  async function register(number,title){
   await btn("Register drawing").click();
   await input("Drawing number",number);
   for(const [label,value] of Object.entries({"Drawing title":title,"Discipline":metadata.discipline,"Source application":metadata.application,"Drawing units":metadata.units,"Opaque file reference":metadata.fileRef,"File version":metadata.fileVersion,"SHA-256 digest":metadata.sha256,"Reason":"Initial draft"}))await input(label,value);
   await btn("Save drawing").click();await idle();
  }
  await launch.first().click();await visible("No drawings registered for this project.");
  await register(" a-101 ","Reception elevation");await visible("Drawing history saved.");
  assert.equal(drawings.size,1);let d=[...drawings.values()][0];assert.equal(d.drawing.drawingNumber,"A-101");assert.equal(d.drawing.revisionNo,1);
  await btn("Create revision").click();await input("Drawing title","Reception revised");await input("File version","v2");await input("Reason","Updated details");
  mode="lost";await btn("Save revision").click();await visible("Save outcome could not be confirmed. Retry the same request, or refresh and inspect history before creating another operation.");await idle();await btn("Retry same request").waitFor();
  assert.equal(await dialog.getByLabel("Drawing title",{exact:true}).isDisabled(),true);
  const lost=submitted.at(-1);await btn("Retry same request").click();await visible("Original request confirmed. No duplicate revision created.");await idle();assert.deepEqual(submitted.at(-1),lost);
  d=[...drawings.values()][0];assert.equal(d.events.length,2);assert.equal(d.events[1].metadata.title,"Reception elevation");
  await btn("Archive drawing").click();await input("Reason","Superseded draft");await btn("Save archive").click();await idle();await btn("Restore drawing").waitFor();assert.equal(await btn("Create revision").count(),0);
  await btn("Restore drawing").click();await input("Reason","Resume work");await btn("Save restore").click();await idle();await btn("Create revision").waitFor();
  d=[...drawings.values()][0];assert.equal(d.events.length,4);assert.equal(d.drawing.revisionNo,2);assert.equal(d.drawing.archived,false);
  await btn("Load older events").click();await visible("Event 1 · Revision 1 · Registered");
  await dialog.getByText("Technical snapshot",{exact:true}).last().click();await visible("Reception elevation");
  await btn("Create revision").click();await input("Drawing title","Stale edit");await input("Reason","Stale attempt");mode="conflict";
  await btn("Save revision").click();await dialog.getByRole("alert").waitFor();
  assert.match(await dialog.getByRole("alert").innerText(),/Refresh and review/);assert.equal(await btn("Save revision").isDisabled(),true);assert.equal(drawings.get(d.drawing.drawingId).events.length,4);
  await btn("Refresh register").click();await idle();assert.equal(await btn("Save revision").count(),0);
  await register("A-102","Second drawing");await register("A-103","Third drawing");
  await btn("Load more drawings").click();await btn("View history A-103").waitFor();await idle();
  await dialog.getByRole("region",{name:"Current drawing register"}).getByRole("combobox").selectOption("archived");await visible("No loaded drawings match this filter.");
  await dialog.getByRole("region",{name:"Current drawing register"}).getByRole("combobox").selectOption("all");
  await btn("Close register").click();await launch.last().click();await visible("No drawings registered for this project.");assert.equal(await btn("Register drawing").count(),0);
  await btn("Close register").click();canWrite=false;await launch.first().click();await btn("View history A-101").click();await visible("Read-only until permissions and project state allow edits.");assert.equal(await btn("Create revision").count(),0);
  await btn("Close register").click();mode="unavailable";await launch.first().click();await visible("Drawing register is not enabled on this database yet.");assert.equal(await btn("Register drawing").count(),0);
  mode="denied";await btn("Refresh register").click();await visible("denied");assert.equal(await btn("Register drawing").count(),0);
  await btn("Close register").click();mode="";await page.setViewportSize({width:390,height:844});await launch.first().click();await btn("View history A-101").click();await idle();assert.equal(await dialog.isVisible(),true);await btn("Close register").click();
  assert.deepEqual(failures,[]);assert.equal(requests.size,6); // registration, revision, archive, restore, two more registrations.
  console.log("PASS: P3-B.4 browser component verification (fictional API): lazy load, scoped register, immutable snapshot view, exact retry, lifecycle, conflict refresh, pagination, filters, read-only, unavailable/denied, mobile interaction.");
 }finally{if(browser)await browser.close();if(server)await new Promise(resolve=>server.close(resolve));}
}
run().catch(e=>{console.error("STOP:",e.message);process.exitCode=1;});
