const assert=require("node:assert/strict");
const {test}=require("node:test");
const {createWorkspaceClient}=require("../src/lib/authorization/workspaceClient.ts");
const uid="00000001-1234-4234-8234-123456789abc",other="00000002-1234-4234-8234-123456789abc";
const a={id:"00000003-1234-4234-8234-123456789abc",name:"A",role:"admin"};
const b={id:"00000004-1234-4234-8234-123456789abc",name:"B",role:"owner"};
const info=(x={})=>({userId:uid,workspaces:[a],current:a,members:[],selectionBound:false,...x});
const ok=value=>Response.json(value);
function fixture(replies,multi=true){
  const calls=[];let queue=Promise.resolve();
  const coord=(fn,signal)=>{const result=queue.then(()=>{signal?.throwIfAborted();return fn();});queue=result.then(()=>{},()=>{});return result;};
  const send=async(url,opts)=>{calls.push({url,...opts});assert.equal(url,"/api/workspaces");assert.equal(opts.credentials,"same-origin");assert.equal(opts.redirect,"error");assert.equal(opts.cache,"no-store");assert.ok(replies.length,"Unexpected request");return replies.shift();};
  return {...createWorkspaceClient(send,coord,()=>multi),calls,replies};
}
test("single workspace binds by authenticated POST and confirms cookie",async()=>{
 const f=fixture([ok(info()),ok({workspaceId:a.id}),ok(info({selectionBound:true}))],false);
 assert.equal((await f.readWorkspaceInfo()).selectionBound,true);
 assert.deepEqual(JSON.parse(f.calls[1].body),{action:"bindCurrent",userId:uid,workspaceId:a.id});
 assert.equal(f.calls[1].method,"POST");assert.equal(f.calls.length,3);
});
test("existing binding never rewritten",async()=>{const f=fixture([ok(info({selectionBound:true}))]);assert.equal((await f.readWorkspaceInfo()).selectionBound,true);assert.equal(f.calls.length,1);});
test("no accessible current workspace never bound",async()=>{const f=fixture([ok(info({workspaces:[],current:null}))]);assert.equal((await f.readWorkspaceInfo()).current,null);assert.equal(f.calls.length,1);});
test("revoked current with alternate membership never auto-switches",async()=>{const f=fixture([ok(info({workspaces:[b],current:null}))]);assert.equal((await f.readWorkspaceInfo()).current,null);assert.equal(f.calls.length,1);});
test("authenticated multi-workspace default uses shared coordinator",async()=>{const f=fixture([ok(info({workspaces:[a,b]})),ok({workspaceId:a.id}),ok(info({workspaces:[a,b],selectionBound:true}))]);assert.equal((await f.readWorkspaceInfo()).selectionBound,true);assert.equal(f.calls.length,3);});
test("multi-workspace without cross-tab locks requires explicit selection",async()=>{const f=fixture([ok(info({workspaces:[a,b]}))],false);assert.equal((await f.readWorkspaceInfo()).selectionBound,false);assert.equal(f.calls.length,1);});
test("unauthenticated response does not bind",async()=>{const f=fixture([new Response(null,{status:401})]);assert.equal(await f.readWorkspaceInfo(),null);assert.equal(f.calls.length,1);});
test("malformed response never binds",async()=>{const f=fixture([ok({...info(),selectionBound:undefined})]);await assert.rejects(f.readWorkspaceInfo(),/Workspace unavailable/);assert.equal(f.calls.length,1);});
test("foreign fallback id never binds",async()=>{const f=fixture([ok(info({current:b}))]);await assert.rejects(f.readWorkspaceInfo(),/Workspace unavailable/);assert.equal(f.calls.length,1);});
test("stale selection denial never retries",async()=>{const f=fixture([ok(info()),Response.json({error:"Workspace changed."},{status:409})]);await assert.rejects(f.readWorkspaceInfo(),/Workspace changed/);assert.equal(f.calls.length,2);});
test("unauthorized binding never retries",async()=>{const f=fixture([ok(info()),Response.json({error:"Workspace access denied."},{status:403})]);await assert.rejects(f.readWorkspaceInfo(),/Workspace access denied/);assert.equal(f.calls.length,2);});
test("mismatched POST response rejected",async()=>{const f=fixture([ok(info()),ok({workspaceId:b.id})]);await assert.rejects(f.readWorkspaceInfo(),/did not match/);assert.equal(f.calls.length,2);});
test("POST success without confirmed cookie rejected",async()=>{const f=fixture([ok(info()),ok({workspaceId:a.id}),ok(info())]);await assert.rejects(f.readWorkspaceInfo(),/could not be confirmed/);assert.equal(f.calls.length,3);});
test("account changed between binding and confirmation rejected",async()=>{const f=fixture([ok(info()),ok({workspaceId:a.id}),ok(info({userId:other,selectionBound:true}))]);await assert.rejects(f.readWorkspaceInfo(),/could not be confirmed/);});
test("changed workspace during confirmation rejected",async()=>{const f=fixture([ok(info()),ok({workspaceId:a.id}),ok(info({workspaces:[b],current:b,selectionBound:true}))]);await assert.rejects(f.readWorkspaceInfo(),/could not be confirmed/);});
test("aborted call has no request",async()=>{const f=fixture([]),controller=new AbortController();controller.abort();await assert.rejects(f.readWorkspaceInfo(controller.signal),/abort/i);assert.equal(f.calls.length,0);});
test("concurrent consumers issue one bind",async()=>{const f=fixture([ok(info()),ok({workspaceId:a.id}),ok(info({selectionBound:true})),ok(info({selectionBound:true}))]);const result=await Promise.all([f.readWorkspaceInfo(),f.readWorkspaceInfo()]);assert(result.every(x=>x.selectionBound));assert.equal(f.calls.filter(x=>x.method==="POST").length,1);});
test("explicit workspace action uses the same coordinator",async()=>{const f=fixture([ok(info()),ok({workspaceId:a.id}),ok(info({selectionBound:true})),ok({workspaceId:b.id})]);await Promise.all([f.readWorkspaceInfo(),f.action({action:"select",workspaceId:b.id})]);assert.deepEqual(JSON.parse(f.calls[3].body),{action:"select",workspaceId:b.id});});
