"use strict";
const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const assert=require("node:assert/strict");
const req=require("node:module").createRequire(path.resolve("package.json"));
const groups=[
 [/^Fibonatree Development$/i,[
 ["PRJ-00001","legacy","Legacy workflow"],
 ["PRJ-00017","planning","Planning"],
 ["PRJ-00002","review_workflow","Workflow needs review"],
 ["PRJ-00015","review_workflow","Workflow needs review"],
 ["PRJ-00016","planning","Planning"],
 ["PRJ-00018","historical","Historical project"]]],
 [/^Fibonatree\s*[-–—]\s*Live Pilot$/i,[["PRJ-BENNET-RESIDENCE-WAL-00012","production_closed","Production closed"]]],
 [/^OPSM QA\s*[-–—]\s*P0 VERIFICATION$/i,[["PRJ-WALNUT-RECEPTION-CAB-00013","production_closed","Production closed"]]]
];
function unique(rows,test,label){
 const matches=rows.filter(test);
 assert.equal(matches.length,1,"Expected one accessible match for "+label+"; found "+matches.length);
 return matches[0];
}
function validate(body,w,p){
 assert.equal(body.workspaceId,w);const t=body.timeline;assert.equal(t.projectId,p);
 assert.ok(t.events.length>0&&t.events.length<=30);
 for(const e of t.events){
 assert.deepEqual(Object.keys(e).sort(),["actor","area","at","id","title"]);
 assert.ok(e.id&&e.title&&e.area&&Number.isFinite(Date.parse(e.at)));
 }
 if(t.next!==null)assert.equal(t.next,t.events.at(-1).id);
 return t;
}
async function fingerprint(ids){
 const url=new URL(process.env.DATABASE_URL);
 assert.ok(["postgres:","postgresql:"].includes(url.protocol)&&["localhost","127.0.0.1"].includes(url.hostname)&&url.port==="5432"&&url.pathname==="/opossum_dev"&&!url.search&&!url.hash,"Expected local opossum_dev on port 5432.");
 const client=new (req("pg").Client)({host:"127.0.0.1",port:5432,database:"opossum_dev",user:decodeURIComponent(url.username),password:decodeURIComponent(url.password),connectionTimeoutMillis:5000});
 await client.connect();
 try{
   await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
   await client.query("SET LOCAL statement_timeout='20s'");
   const result={};
   for(const table of ["inventory_stock_balances","inventory_stock_movements","material_identity_links","estimate_awards","project_material_reservations","tasks","project_milestones","knowledge_production_closeouts"]){
     const rows=(await client.query("SELECT md5(to_jsonb(x)::text) AS digest FROM public."+table+" x WHERE workspace_id=ANY($1::uuid[]) ORDER BY digest",[ids])).rows;
     result[table]=require("node:crypto").createHash("sha256").update(JSON.stringify(rows)).digest("hex");
   }
   await client.query("ROLLBACK");
   return result;
 }finally{await client.end()}
}
async function main(){
 const origin="https://fibonatree.taild5b02e.ts.net";
 assert.ok([origin,origin+"/"].includes(process.env.APP_URL),"Expected the configured Fibonatree Tailscale HTTPS origin.");
 console.log("Verified APP_URL",origin);
 if(process.argv[2]==="--check")return;
 const {chromium}=req("@playwright/test");
 let browser;
 for(const channel of ["msedge","chrome",undefined]){
   try{browser=await chromium.launch({headless:false,channel});break}catch{}
 }
 assert.ok(browser,"Install Edge, Chrome or Playwright Chromium.");
 const dir=path.join(os.homedir(),"Opossum-Backups","P2E-UI-"+Date.now());
 fs.mkdirSync(dir,{recursive:true});console.log("Private screenshots:",dir);
 const context=await browser.newContext({viewport:{width:1440,height:1000},serviceWorkers:"block"});
 const page=await context.newPage();
 page.setDefaultTimeout(20000);
 let original,checked=0;
 const blocked=[];
 async function select(id){
   const res=await context.request.post(origin+"/api/workspaces",{headers:{Origin:origin},data:{action:"select",workspaceId:id},maxRedirects:0});
   assert.equal(res.status(),200,"Workspace selection failed. Check APP_URL and access.");
   assert.equal((await res.json()).workspaceId,id);
 }
 try{
   await page.route("**/*",route=>{
     const r=route.request();
     if(r.isNavigationRequest() && new URL(r.url()).origin!==origin)return route.abort();
     return route.fallback();
   });
   const login=await page.goto(origin+"/login",{waitUntil:"domcontentloaded"});
   assert.ok(login?.ok() && new URL(page.url()).origin===origin,"Check Tailscale and the OPOSSUM HTTPS login page.");
   const rl=require("node:readline/promises").createInterface({input:process.stdin,output:process.stdout});
   try{await rl.question("Sign in inside the new browser window. Once CORE opens, press Enter here. ")}finally{rl.close()}
   const info=await context.request.get(origin+"/api/workspaces",{maxRedirects:0});
   assert.equal(info.status(),200,"Sign in to the local app first.");
   const {workspaces,current}=await info.json();
   const plan=groups.map(([pattern,projects])=>[unique(workspaces,w=>pattern.test(w.name.trim()),pattern),projects]);
   original=current?.id;
   assert.ok(original,"Select a workspace before verification.");
   const baseline=await fingerprint(plan.map(([w])=>w.id));
   await context.route("**/*",route=>{
     const request=route.request();
     if(!["GET","HEAD","OPTIONS"].includes(request.method())){
       blocked.push(request.method()+" "+new URL(request.url()).pathname);
       return route.abort();
     }
     return route.continue();
   });
   for(const [workspace,projects] of plan){
     const w=workspace.id;
     await select(w);
     const list=await context.request.get(origin+"/api/projects?workspaceId="+w,{maxRedirects:0});
     assert.equal(list.status(),200);
     const result=await list.json();assert.equal(result.workspaceId,w);
     for(const [ref,state,label] of projects){
       console.log("Checking",workspace.name,ref);
       const p=unique(result.projects,q=>q.reference_number===ref,ref).id;
       const [response]=await Promise.all([page.waitForResponse(res=>{
         const u=new URL(res.url());
         return u.pathname==="/api/projects/readiness"&&u.searchParams.get("workspaceId")===w&&u.searchParams.get("projectId")===p;
       }),page.goto(origin+"/projects/"+p,{waitUntil:"domcontentloaded"})]);
       assert.equal(response.status(),200);
       const body=await response.json(),r=body.readiness;
       assert.equal(body.workspaceId,w);assert.equal(r.projectId,p);assert.equal(r.reference,ref);
       assert.equal(r.state,state,ref+" readiness differs from P2-A; inspect recent changes");
       await page.getByRole("region",{name:"Project readiness",exact:true}).getByText(label,{exact:true}).waitFor();
       const nav=page.getByRole("navigation",{name:"Project workspace sections"});
       const tab=name=>nav.getByRole("button",{name,exact:true}).click();
       if(ref==="PRJ-00016"){
         assert.ok(["owner","admin"].includes(workspace.role),"Run the draft test as development owner/admin.");
         const marker="P2E unsaved "+Date.now();
         await tab("Tasks");
         const task=page.getByPlaceholder("What needs to get done?");
         await task.fill(marker);
         await tab("Milestones");
         await page.getByRole("button",{name:"+ Add Milestone",exact:true}).click();
         const milestone=page.getByPlaceholder("e.g. Fabrication Complete");
         await milestone.fill(marker);
         await tab("Activity");
         await tab("Tasks");
         assert.equal(await task.inputValue(),marker);
         await task.fill("");
         await nav.getByRole("button",{name:/^Milestones/}).click();
         await milestone.waitFor();
         assert.equal(await milestone.inputValue(),marker);
         await page.getByRole("button",{name:"Cancel",exact:true}).click();
         await milestone.waitFor({state:"hidden"});
         await tab("Overview");
         console.log("PASS: task and milestone drafts survive tab changes; neither was saved.");
       }
       const panel=page.getByRole("region",{name:"Project activity",exact:true});
       const items=panel.locator("ol > li");
       async function load(button,before=null){
         const [res]=await Promise.all([page.waitForResponse(r=>{
           const u=new URL(r.url()),q=u.searchParams;
           return u.origin===origin&&u.pathname==="/api/projects/timeline"&&q.get("projectId")===p&&q.get("workspaceId")===w&&q.get("before")===before;
         }),button.click()]);
         assert.equal(res.status(),200,"Timeline HTTP "+res.status());
         assert.match(res.headers()["cache-control"],/no-store/);
         const t=validate(await res.json(),w,p);
         await panel.getByRole("status").filter({hasText:"Newest first"}).waitFor();
         return t;
       }
       const first=await load(page.getByRole("button",{name:"View project activity",exact:true}));
       let batch=first,events=[];
       for(;;){
         events.push(...batch.events);
         assert.equal(new Set(events.map(e=>e.id)).size,events.length,"Duplicate event");
         assert.equal(await items.count(),events.length);
         if(!batch.next)break;
         batch=await load(panel.getByRole("button",{name:"Load older activity"}),batch.next);
       }
       for(let i=1;i<events.length;i++)assert.ok(Date.parse(events[i-1].at)>=Date.parse(events[i].at),"Incorrect order");
       assert.ok(events.some(e=>e.title==="Project created"));
       if(state==="production_closed")assert.ok(events.some(e=>e.title==="Production closed"));
       assert.equal(events.filter(e=>e.id.startsWith("award:")).length,r.evidence.awardedEstimates,ref+" award count mismatch");
       assert.equal(events.some(e=>e.title==="Production closed"),r.evidence.productionClosed,ref+" closeout mismatch");
       const titles=await items.evaluateAll(rows=>rows.map(row=>row.querySelectorAll("p")[1].textContent));
       assert.deepEqual(titles,events.map(e=>e.title));
       const area=events.at(-1).area;
       await panel.getByRole("combobox").selectOption({label:area});
       await page.waitForFunction(n=>document.querySelectorAll('section[aria-label="Project activity"] ol > li').length===n,events.filter(e=>e.area===area).length);
       const refreshed=await load(panel.getByRole("button",{name:"Refresh activity"}));
       assert.deepEqual(refreshed,first,"Events changed during verification");
       await panel.scrollIntoViewIfNeeded();
       await page.screenshot({path:path.join(dir,ref+".png")});
       checked++;console.log("PASS",ref,events.length,"events",events.length>30?"pagination verified":"single page");
     }
   }
   assert.equal(checked,8);
   assert.deepEqual(await fingerprint(plan.map(([w])=>w.id)),baseline,"Protected rows changed during this run. Inspect concurrent activity.");
   console.log("PASS: inventory, links, awards, reservations, movements, tasks, milestones and production closeouts unchanged.");
   assert.equal(blocked.length,0,"Unexpected page writes blocked: "+blocked.join(", "));
 } finally {
   try{
     if(original)await select(original);
   } finally {await browser.close()}
 }
 console.log("PASS: P2-E live UI verification complete. Eight projects checked. Screenshots saved locally.");
}
module.exports={groups,unique,validate};
if(require.main===module)main().catch(e=>{console.error("STOP:",e.message);process.exitCode=1});
