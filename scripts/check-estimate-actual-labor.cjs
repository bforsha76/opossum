const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");

module.exports = async function checkActualLabor({time, next, origin, workspaceId, estimate, standalone, client}) {
  const endpoint = origin + "/api/estimates/time";
  const target = {workspaceId,estimateId:estimate.id,revision:"1"};
  const base = {...target,processKey:"1",workDate:"2026-12-08"};
  async function post(extra,status=200) {
    const response = await time.POST(new next.NextRequest(endpoint,{
      method:"POST",headers:{origin,"content-type":"application/json"},body:JSON.stringify({...base,...extra})
    }));
    assert.equal(response.status,status,JSON.stringify(await response.json()));
  }
  async function read(query) {
    const response = await time.GET(new next.NextRequest(endpoint+"?"+new URLSearchParams(query)));
    const result = await response.json();
    assert.equal(response.status,200,JSON.stringify(result));
    return result;
  }
  const manual = {action:"manual",entryId:randomUUID(),hours:"0.5"};
  await post({...manual,estimateId:standalone.id},409);
  await post({...manual,processKey:"99"},400);
  await post({...manual,workDate:"2026-02-30"},400);
  await post(manual);
  await post(manual);
  await post({...manual,hours:"1"},409);
  const before = (await read(target)).processes[0];
  assert.equal(before.name,"Sanding");
  assert.equal(before.quotedHours,10);
  assert.equal(before.seconds,1800);
  const timer = {action:"start",entryId:randomUUID()};
  await post(timer);
  await post(timer);
  await post({...timer,entryId:randomUUID()},409);
  assert.equal((await read({workspaceId})).active.id,timer.entryId);
  await post({action:"stop",entryId:randomUUID()},404);
  await post({...timer,action:"stop"});
  await post({...timer,action:"stop"});
  const after = await read(target);
  assert.equal(after.active,null);
  assert.equal(after.processes[0].quotedHours,10);
  assert.ok(after.processes[0].seconds>1800);
  const events = await client.query("SELECT data FROM public.estimate_labor_events WHERE workspace_id=$1 AND kind='actual.logged' ORDER BY cursor",[workspaceId]);
  assert.equal(events.rowCount,2);
  assert.equal(events.rows[0].data.basis,"actual");
  assert.equal(events.rows[0].data.sessionSeconds,1800);
  assert.equal(events.rows[1].data.method,"timer");
  console.log("PASS: Manual labor, timer recovery, retry protection, quoted hours and actual observations.");
};
