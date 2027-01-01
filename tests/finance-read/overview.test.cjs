"use strict";
const test=require("node:test"),a=require("node:assert/strict");
const c=require("../dist/lib/finance/contracts.js"),q=require("../dist/lib/finance/queries.js"),{readOverview}=require("../dist/lib/finance/readOverview.js");
const project="active_project_recorded_value",po="ordered_po_remaining_at_line_price";
const row=(known,unknown,invalid,subtotal)=>({eligible:String(known+unknown+invalid),known:String(known),unknown:String(unknown),invalid:String(invalid),subtotal});
const installed={ledger_count:"1",ledger_match:true,table_count:"8",sealed_count:"8",guard_count:"1",policy_count:"0"};
const absent={ledger_count:"0",ledger_match:false,table_count:"0",sealed_count:"0",guard_count:"0",policy_count:"0"};
const timestamp="2026-12-31T20:24:38.000Z",snapshot={as_of:timestamp,read_only:"on",isolation:"repeatable read"};
const scope={workspaceId:"10000000-0000-4000-8000-00000000000A",role:"owner"};
const code=(name)=>({code:name});
for(const [i,v,w] of [
 ["zero","0",0n],["cent","0.01",1n],["one","1",100n],["trailing","1.2",120n],["max","999999999999999999999999999999999999.99",10n**38n-1n]
]) test("USD parse "+i,()=>a.equal(c.fixed(v,2,36),w));
for(const v of [null,undefined,0,1.2,""," 1","1 ","+1","-0","-1","1e2","NaN","Infinity","-Infinity","1.001","01","1.",".1","1,000","1000000000000000000000000000000000000","0.00\n",{},[]])test("reject amount "+JSON.stringify(v),()=>a.throws(()=>c.fixed(v,2,36),code("INVALID_SOURCE_RESULT")));
for(const [x,y] of [[0n,"0.00"],[1n,"0.01"],[123n,"1.23"],[10n**38n-1n,"999999999999999999999999999999999999.99"]])test("format "+y,()=>a.equal(c.usd(x),y));
for(const x of [-1n,10n**38n,12,"1"])test("reject format "+String(x),()=>a.throws(()=>c.usd(x),code("INVALID_SOURCE_RESULT")));
for(const [name,ordered,received,price,expected] of [
 ["half cent","0.5","0","0.01",1n],["below half","0.499999","0","0.01",0n],["above half","0.500001","0","0.01",1n],
 ["remaining","5.5","1.25","10.01",4254n],["fully received","1","1","10",0n],
 ["quantity minimum","0.000001","0","999999999999.99",100000000n],["true zero price","50","0","0",0n]
])test("PO "+name,()=>a.equal(c.poLineCents(ordered,received,price),expected));
for(const args of [["0","0","1"],["1","2","1"],["1","-1","1"],["NaN","0","1"],["1","NaN","1"],["1","0",null],["1","0","NaN"],["1","0","-1"],["1.0000001","0","1"],["100000000000000","0","1"],["1","0","1000000000000"]])test("reject PO "+JSON.stringify(args),()=>a.throws(()=>c.poLineCents(...args),code("INVALID_SOURCE_RESULT")));
test("line rounding precedes sum",()=>a.equal(c.poLineCents("0.5","0","0.01")*2n,2n));
test("empty means zero",()=>a.deepEqual(c.decodeMetric(project,row(0,0,0,"0")),{currency:"USD",basis:project,coverage:{eligible:0,known:0,unknown:0,invalid:0},state:"complete",amount:"0.00"}));
test("recorded zero is known",()=>a.equal(c.decodeMetric(project,row(1,0,0,"0.00")).coverage.known,1));
test("complete amount",()=>a.equal(c.decodeMetric(project,row(2,0,0,"123.45")).amount,"123.45"));
test("partial missing",()=>a.deepEqual(c.decodeMetric(project,row(1,1,0,"10.5")).issues,["MISSING_PROJECT_VALUE"]));
test("partial invalid",()=>a.deepEqual(c.decodeMetric(project,row(1,0,1,"10")).issues,["INVALID_PROJECT_VALUE"]));
test("partial PO both",()=>{const r=c.decodeMetric(po,row(1,1,1,"0"));a.equal(r.state,"partial");a.equal(r.knownSubtotal,"0.00");a.deepEqual(r.issues,["MISSING_PO_UNIT_COST","INVALID_PO_LINE"]);a.ok(!("amount" in r))});
test("all missing is unavailable",()=>{const r=c.decodeMetric(po,row(0,2,0,"0"));a.equal(r.state,"unavailable");a.ok(!("amount" in r)&&!("knownSubtotal" in r))});
test("all invalid is unavailable",()=>a.equal(c.decodeMetric(project,row(0,0,2,"0")).state,"unavailable"));
for(const d of [null,[],{}, {...row(1,0,0,"1"),eligible:"2"}, {...row(1,0,0,"1"),known:1}, {...row(1,0,0,"1"),known:"-1"}, {...row(1,0,0,"1"),known:"9007199254740992"}, {...row(1,0,0,"1"),known:"01"},row(0,1,0,"1"),row(1,0,0,"NaN"),row(1,0,0,"1.001"),{...row(1,0,0,"1"),extra:"x"}])test("reject invalid aggregate "+JSON.stringify(d),()=>a.throws(()=>c.decodeMetric(project,d),code("INVALID_SOURCE_RESULT")));
test("unknown basis denied",()=>a.throws(()=>c.decodeMetric("balance",row(1,0,0,"1")),code("INVALID_SOURCE_RESULT")));
test("installed inactive",()=>a.deepEqual(c.decodeFoundation(installed),{state:"installed_inactive",postingEnabled:false}));
test("not installed",()=>a.deepEqual(c.decodeFoundation(absent),{state:"not_installed",postingEnabled:false}));
for(const d of [{...installed,ledger_match:false},{...installed,table_count:"9"},{...installed,sealed_count:"7"},{...installed,guard_count:"0"},{...installed,policy_count:"1"},{...absent,guard_count:"1"},{...absent,table_count:"1"},{...absent,ledger_count:"1"}])test("inconsistent foundation "+JSON.stringify(d),()=>a.throws(()=>c.decodeFoundation(d),code("INCONSISTENT_FOUNDATION")));
test("reject malformed foundation",()=>a.throws(()=>c.decodeFoundation({...installed,ledger_match:"true"}),code("INVALID_SOURCE_RESULT")));
test("accept read-only snapshot",()=>a.equal(c.decodeSnapshot(snapshot),timestamp));
for(const d of [{...snapshot,read_only:"off"},{...snapshot,isolation:"read committed"},{...snapshot,isolation:"serializable"}])test("reject transaction "+JSON.stringify(d),()=>a.throws(()=>c.decodeSnapshot(d),code("READ_CONTEXT_REQUIRED")));
for(const t of ["2026-02-30T00:00:00.000Z","2026-12-31","2026-12-31T20:24:38Z","bad"])test("reject timestamp "+t,()=>a.throws(()=>c.decodeSnapshot({...snapshot,as_of:t}),code("INVALID_SOURCE_RESULT")));
function client(rows=[snapshot,installed,row(1,1,0,"10"),row(2,0,0,"20")]) {const calls=[];return {calls,query:async(sql,args)=>{calls.push([sql,args]);return {rows:[rows[calls.length-1]]}}};}
test("overview one snapshot, metadata and two aggregate reads in order",async()=>{const x=client(),r=await readOverview(x,scope);a.deepEqual(x.calls,[[q.SNAPSHOT_SQL,[]],[q.FOUNDATION_SQL,[]],[q.PROJECT_SQL,[scope.workspaceId.toLowerCase()]],[q.PO_SQL,[scope.workspaceId.toLowerCase()]]]);a.equal(r.workspaceId,scope.workspaceId.toLowerCase());a.equal(r.asOf,timestamp);a.equal(r.mode,"operational_read_only");a.equal(r.metrics.activeProjectValue.state,"partial");a.equal(r.metrics.openPurchaseCommitment.amount,"20.00");a.ok(r.unavailable.some(x=>x.metric==="cashPosition"&&x.reason==="NO_AUTHORIZED_SOURCE"));a.equal(r.foundation.postingEnabled,false);a.doesNotThrow(()=>JSON.stringify(r))});
test("admin passes candidate scope precondition",async()=>a.equal((await readOverview(client(),{...scope,role:"admin"})).contractVersion,"1"));
for(const s of [null,{...scope,role:"manager"},{...scope,role:"member"},{...scope,role:"viewer"},{...scope,workspaceId:"bad"},{...scope,workspaceId:"' OR 1=1--"}])test("invalid scope does no query "+JSON.stringify(s),async()=>{const x=client();await a.rejects(readOverview(x,s),code("READ_CONTEXT_REQUIRED"));a.equal(x.calls.length,0)});
test("read-write transaction stops before metadata",async()=>{const x=client([{...snapshot,read_only:"off"}]);await a.rejects(readOverview(x,scope),code("READ_CONTEXT_REQUIRED"));a.equal(x.calls.length,1)});
test("foundation inconsistency stops before business data",async()=>{const x=client([snapshot,{...installed,policy_count:"1"}]);await a.rejects(readOverview(x,scope),code("INCONSISTENT_FOUNDATION"));a.equal(x.calls.length,2)});
test("not installed allows source reads, no posting",async()=>{const r=await readOverview(client([snapshot,absent,row(0,0,0,"0"),row(0,0,0,"0")]),scope);a.equal(r.foundation.state,"not_installed");a.equal(r.metrics.activeProjectValue.amount,"0.00")});
test("database failure is generic, never raw SQL or secret",async()=>{await a.rejects(readOverview({query:async()=>{throw Error("sensitive database detail")}},scope),e=>e.message==="SOURCE_UNAVAILABLE"&&e.code==="SOURCE_UNAVAILABLE")});
for(const rows of [[],[snapshot,snapshot],null])test("reject cardinality "+JSON.stringify(rows),async()=>a.rejects(readOverview({query:async()=>({rows})},scope),code("INVALID_SOURCE_RESULT")));
test("SQL scope and no jobs fanout",()=>{a.match(q.PROJECT_SQL,/r\.workspace_id=p\.workspace_id AND r\.id=p\.record_id/);a.match(q.PROJECT_SQL,/p\.workspace_id=\$1::uuid/);a.match(q.PO_SQL,/o\.workspace_id=l\.workspace_id AND o\.id=l\.order_id/);a.match(q.PO_SQL,/o\.workspace_id=\$1::uuid/);a.doesNotMatch(q.PO_SQL,/purchase_order_line_jobs|purchase_order_receipts/);a.match(q.PO_SQL,/round\(\(oq-rq\)\*price,2\)/)});
test("static queries contain no mutations, locking or sealed data reads",()=>{for(const s of Object.values(q)){a.doesNotMatch(s,/\b(?:INSERT|UPDATE|DELETE|TRUNCATE|ALTER|DROP|GRANT|REVOKE|CALL|LOCK)\b|FOR\s+(?:SHARE|UPDATE)/i);a.doesNotMatch(s,/FROM\s+public\.finance_/i)}});
