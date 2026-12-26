"use strict";
// Offline unit checks. No real application modules or database connections.
const fs=require("node:fs"), assert=require("node:assert/strict"), ts=require("typescript");
const file="src/lib/engineering/componentRegister.ts";
const js=ts.transpileModule(fs.readFileSync(file,"utf8"),{compilerOptions:{
  module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const w="aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",p=w.replaceAll("a","b"),id=w.replaceAll("a","c");
const params=s=>new URLSearchParams("workspaceId="+w+"&projectId="+p+s);
const d="&componentId="+id;
let queue=[],seen=[],deny=false,expire=false;
const db={async query(sql,args){
  assert.match(sql.trim(),/^SELECT /);
  assert.doesNotMatch(sql,/command_payload|session_check|estimate_awards|SELECT\s+\*/i);
  assert.deepEqual(args.slice(0,2),[w,p]);
  seen.push({sql,args});
  assert.ok(queue.length,"unexpected query");
  return {rows:queue.shift()};
}};
const modules={
  "server-only":{},
  "@/lib/database":{withTransaction:fn=>fn(db)},
  "@/lib/authorization/workspaceSelection":{workspaceIdPattern:/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i},
  "@/lib/authorization/transactionAccess":{
    async requireTransactionAccess(c,a){
      assert.equal(c,db);
      assert.deepEqual(a,{workspaceId:w,userId:"u",sessionId:"s",allowedRoles:["owner","admin","manager","member","viewer"]});
      if(deny)throw Error("denied");
    },
    async assertTransactionSession(c,s,u){
      assert.equal(c,db);assert.equal(s,"s");assert.equal(u,"u");
      if(expire)throw Error("expired");
    }
  }
};
const api={};
require("node:vm").runInThisContext("(function(exports,require){"+js+"\n})")(api,key=>{
  assert.ok(Object.hasOwn(modules,key));return modules[key];
});
const read=s=>api.readComponentRegister(params(s),"u","s");
async function main(){
  for(const bad of ["&state=none","&state=all&state=all","&afterNumber=","&afterNumber=x","&workspaceId="+w,"&revisionNo=1","&actor=u",d+"&state=active",d+"&revisionNo=1&beforeEventNo=2",d+"&beforeEventNo=0",d+"&revisionNo=2147483648",d+"&revisionNo=1.2","&componentId=bad"]){
    assert.throws(()=>api.readComponentQuery(params(bad)),{status:400});
  }
  assert.throws(()=>api.readComponentQuery(new URLSearchParams()),{status:400});
  deny=true;await assert.rejects(read(""),/denied/);assert.equal(seen.length,0);deny=false;
  queue=[[]];await assert.rejects(read(""),{status:404});
  const project=[{editable:false}];
  queue=[project,Array.from({length:51},(_,i)=>({componentNumber:"N"+(100+i)}))];
  let result=await read("&state=archived&afterNumber=N099");
  assert.equal(result.items.length,50);assert.equal(result.nextAfterNumber,"N149");assert.equal(result.canWrite,false);
  assert.deepEqual(seen.at(-1).args,[w,p,"archived","N099"]);
  queue=[project,[]];result=await read("");
  assert.deepEqual(seen.at(-1).args,[w,p,"active",null]);assert.equal(result.nextAfterNumber,null);
  queue=[project,[]];await assert.rejects(read(d),{status:404});
  queue=[project,[]];await assert.rejects(read(d+"&revisionNo=6"),{status:404});
  const snap={revisionNo:2,specification:{length:"1.125000",drawings:[],materials:[],sources:[]}};
  queue=[project,[snap]];result=await read(d+"&revisionNo=2");
  assert.equal(result.snapshot,snap);assert.equal(result.events,undefined);
  assert.deepEqual(seen.at(-1).args,[w,p,id,2]);
  for(const name of ["drawings","materials","sources"]) assert.ok(seen.at(-1).sql.includes("engineering_component_revision_"+name));
  queue=[[{editable:true}],[{eventNo:60,revisionNo:2,archived:true}],[snap],Array.from({length:51},(_,i)=>({eventNo:55-i}))];
  result=await read(d+"&beforeEventNo=56");
  assert.deepEqual(seen.at(-2).args,[w,p,id,2]);assert.deepEqual(seen.at(-1).args,[w,p,id,60,56]);
  assert.equal(result.events.length,50);assert.equal(result.nextBeforeEventNo,6);assert.equal(result.component.archived,true);
  assert.equal(result.component.specification.length,"1.125000");
  expire=true;queue=[project,[]];await assert.rejects(read(""),/expired/);
  assert.equal(queue.length,0);console.log("PASS: P3-C.3c offline service tests (mock client)");
}
main().catch(e=>{console.error(e);process.exitCode=1});
