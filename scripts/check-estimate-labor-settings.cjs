const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");

module.exports = async function checkLaborSettings({ route, next, origin, workspaceId, projectId }) {
  async function call(method, params, body, expected = 200) {
    const url = new URL("/api/estimates", origin);
    url.search = new URLSearchParams(params).toString();
    const response = await route[method](new next.NextRequest(url, {
      method, headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body),
    }));
    const result = await response.json();
    assert.equal(response.status, expected, JSON.stringify(result));
    return result;
  }
  const { laborSettings } = await call("GET", { workspaceId, view: "laborSettings" });
  assert.equal(laborSettings.version, "0");
  const line = { category: "labor", description: "Sanding", unit: "hr", quantity: "999",
    unitCost: "999", shopProcess: "Sanding", workQuantity: "36", workUnit: "sq ft", laborProfileVersion: "0" };
  const draftId = randomUUID();
  await call("PUT", { view: "laborPreview" }, { workspaceId, draftId, sequence: 1, lines: [line] });
  const body = { workspaceId, projectId, title: "Rate rehearsal", status: "draft",
    overheadPercent: "0", markupPercent: "0", lines: [line] };
  const first = await call("POST", {}, body, 201);
  const change = { workspaceId, version: "0", hourlyRate: "75", minutes: { ...laborSettings.minutes, Sanding: "6" } };
  const updated = await call("PUT", {}, change);
  assert.equal(updated.laborSettings.version, "1");
  await call("PUT", {}, change, 409);
  line.laborProfileVersion = "1";
  const second = await call("POST", {}, body, 201);
  for (const [record, hours, price] of [[first, 3, "150.00"], [second, 3.6, "270.00"]]) {
    const result = await call("GET", { workspaceId, estimateId: record.estimate.id, revision: "1" });
    assert.equal(Number(result.estimate.lines[0].quantity), hours);
    assert.equal(result.estimate.estimatedPrice, price);
  }
  const params = { workspaceId, view: "laborEvents" };
  const feed = await call("GET", params);
  assert.deepEqual(feed.events.map(event => event.kind),
    ["draft.measured", "estimate.saved", "settings.changed", "estimate.saved"]);
  assert.equal(feed.events[0].data.draftId, draftId);
  assert.equal(feed.events[0].data.lines[0].estimatedHours, 3);
  assert.equal(feed.events[3].data.lines[0].laborCost, "270.00");
  const tail = await call("GET", { ...params, after: feed.events[2].cursor });
  assert.deepEqual(tail.events, feed.events.slice(3));
  assert.equal((await call("GET", { ...params, workspaceId: randomUUID() })).events.length, 0);
  const addition = { name: "Edge profiling", unit: "linear ft", minutes: "3" };
  const settings = { workspaceId, ...updated.laborSettings, newProcess: addition };
  const custom = await call("PUT", {}, settings);
  assert.equal(custom.laborSettings.version, "2");
  const menu = await call("GET", { workspaceId });
  assert.deepEqual(menu.shopProcesses.find(p => p.name === addition.name), { name: addition.name, unit: addition.unit });
  const separate = await call("GET", { workspaceId: randomUUID(), view: "laborSettings" });
  assert.deepEqual(separate.laborSettings.customProcesses, []);
  await call("PUT", {}, { ...settings, version: "2", newProcess: { ...addition, name: "edge profiling" } }, 400);
  const customLine = { ...line, shopProcess: addition.name, workUnit: addition.unit, workQuantity: "20", laborProfileVersion: "2" };
  const quote = await call("POST", {}, { ...body, lines: [customLine] }, 201);
  const history = await call("GET", { workspaceId, estimateId: quote.estimate.id, revision: "1" });
  assert.equal(Number(history.estimate.lines[0].quantity), 1);
  assert.equal(history.estimate.estimatedPrice, "75.00");
  await call("PUT", { view: "laborPreview" }, { workspaceId, draftId, sequence: 2, lines: [customLine] });
  const events = await call("GET", { ...params, after: feed.nextCursor });
  assert.equal(events.events.at(-1).data.lines[0].process, addition.name);
  console.log("PASS: Custom process persisted, priced, observed and isolated to its workspace.");
  console.log("PASS: Measured sanding, revised rates, preserved quote, draft feed, and workspace cursors.");
};
