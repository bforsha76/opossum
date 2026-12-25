"use strict";
// In-process component behavior tests. No database or browser required.
const assert=require("node:assert/strict"),fs=require("node:fs"),ts=require("typescript");
const source=fs.readFileSync("src/components/projects/ProjectReadinessPanel.tsx","utf8");
const js=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
let snapshot={},focus,refresh,cleanup,selected,revision=0;
const windowShim={setTimeout:f=>{refresh=f},clearTimeout(){},addEventListener:(k,f)=>{focus=f},removeEventListener(){}};
const hooks={useEffect:f=>{if(!cleanup)cleanup=f()},useState:v=>typeof v==="number"?[revision,f=>{revision=f(revision)}]:[snapshot,s=>{snapshot=s}]};
let body={workspaceId:"w",readiness:{advisory:true,projectId:"p",state:"planning",nextAction:{target:"tasks",label:"Review scope",task:{id:"q",displayStep:1}},evidence:{checklist:{completed:0,total:11},awardedEstimates:1,draftPurchaseOrders:0,awaitingReceiptOrders:0}}};
let status=200;
const request=async(url,opts)=>{
 assert.equal(url,"/api/projects/readiness?workspaceId=w&projectId=p");
 assert.equal(opts.cache,"no-store");
 return new Response(JSON.stringify(body),{status});
};
const mod={};
new Function("require","exports","window","fetch",js)(n=>n==="react"?hooks:require(n),mod,windowShim,request);
const render=()=>mod.default({workspaceId:"w",projectId:"p",openTask:id=>{selected=id}});
const html=()=>require("react-dom/server").renderToStaticMarkup(render());
function find(e,label){
 if(Array.isArray(e))return e.map(x=>find(x,label)).find(Boolean);
 if(e?.props)return e.props.children===label?e:find(e.props.children,label);
}
(async()=>{
 render();await refresh();
 find(render(),"View checklist task").props.onClick();assert.equal(selected,"q");
 find(render(),"Refresh readiness").props.onClick();assert.equal(revision,1);
 body.readiness.state="review_workflow";body.readiness.nextAction={target:"board",label:"Inspect board"};
 await focus();assert.match(html(),/href="\/projects"/);
 body.readiness.state="production_closed";await focus();assert.match(html(),/Production closed/);assert.doesNotMatch(html(),/href=|Inspect board/);
 body.workspaceId="wrong";await focus();assert.match(html(),/Readiness unavailable/);
 status=403;await focus();assert.match(html(),/Project access changed/);
 cleanup();
 console.log("PASS: panel task selection, refresh control, focus refresh, board link, closeout, workspace mismatch and access failure");
})().catch(e=>{console.error(e);process.exitCode=1});
