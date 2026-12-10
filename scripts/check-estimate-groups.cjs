const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");

module.exports = async function checkGroups({ route, next, origin, workspaceId }) {
  async function call(method, params, body, expected = 200) {
    const url = new URL("/api/estimates", origin);
    url.search = new URLSearchParams(params).toString();
    const response = await route[method](new next.NextRequest(url, {
      method, headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body),
    }));
    const data = await response.json();
    assert.equal(response.status, expected, JSON.stringify(data));
    return data;
  }
  const processes = [
    ["Rough milling", "board ft", "27"], ["Solid-wood cutting", "board ft", "27"],
    ["Glue-up and clamping", "glue-ups", "1"], ["Sanding", "sq ft", "36"], ["Finishing", "sq ft", "36"],
  ];
  const labor = processes.map(([ref, unit, qty]) => ({ ref, label: ref, unit, qty }));
  const materials = [["lumber", "Board stock", "board ft", "27", "8.00"], ["glue", "Glue", "gallon", "0.1", "40.00"],
    ["finish", "Finish", "gallon", "0.25", "80.00"]];
  const material = materials.map(([ref,label,unit,qty]) => ({ ref,label,unit,qty }));
  for (const [kind, parts] of [["labor",labor], ["material",material]]) {
    const template = { workspaceId, trade:"woodworking", kind, name: "Dinner table", parts };
    await call("PUT", { view: "groups" }, template);
    await call("PUT", { view: "groups" }, template, 409);
  }
  await call("PUT", { view: "groups" }, { workspaceId, kind:"material", trade:"metalwork", name:"Steel frame", parts:[{ ref:"tube",label:"Steel tubing",unit:"linear ft",qty:"12" }] });
  const listing = (await call("GET",{ workspaceId })).groups;
  assert.equal(listing.length,3);
  assert.ok(listing.some(g=>g.trade==="metalwork" && g.name==="Steel frame"));
  assert.equal((await call("GET",{ workspaceId:randomUUID() })).groups.length, 0);
  const size = { width:36, length:72, thickness:1.5 };
  const group = (category, parts) => ({ category, description:"Dinner table", unit:"group", quantity:"99", unitCost:"999", group:{ size, parts } });
  const laborLine = group("labor", labor.map(p => ({ category:"labor", description:p.label, unit:"hr",
    shopProcess:p.ref, workQuantity:p.qty, workUnit:p.unit, laborProfileVersion:"0" })));
  const materialLine = group("material", materials.map(([id,description,unit,quantity,unitCost]) => ({
    category:"material", description, unit, quantity, unitCost, sourceInventoryItemId:id, sourceInventoryName:description,
  })));
  const priced = [];
  for (const line of [laborLine,materialLine]) {
    const result = await call("PUT",{ view:"priceGroup" },{ workspaceId,line });
    priced.push(result.line);
    assert.equal(result.line.quantity,1);
    assert.equal(result.line.unitCost,result.line.extendedCost);
  }
  const remembered = await call("PUT",{view:"priceGroup"},{ workspaceId, rememberDining:true, line:{ ...materialLine, description:"Dining materials" } });
  assert.deepEqual(remembered.template.diningSize,size);
  assert.equal(remembered.template.parts[0].ref,"lumber");
  assert.equal(priced[1].unitCost,"240.00");
  const materialSnapshot = priced[1].group.parts.map(p => p.unitCost);
  const quote = { workspaceId, title:"Grouped top", status:"draft", overheadPercent:"0", markupPercent:"0", lines:priced };
  const created = await call("POST",{},quote,201);
  const revision = async n => (await call("GET",{ workspaceId,estimateId:created.estimate.id,revision:String(n) })).estimate;
  let saved = await revision(1);
  assert.equal(saved.lines.length,2);
  assert.equal(saved.lines[0].group.parts.length,5);
  assert.equal(saved.lines[1].group.parts.length,3);
  assert.deepEqual(saved.lines[0].group.size,size);
  await call("PUT",{ view:"laborPreview" },{ workspaceId,draftId:randomUUID(),sequence:1,lines:[laborLine] });
  const feed = await call("GET",{ workspaceId,view:"laborEvents" });
  assert.equal(feed.events.at(-1).data.lines.length,5);
  priced[1].group.parts[0].unitCost = "9.00";
  await call("PATCH",{},{ ...quote,estimateId:created.estimate.id,expectedRevision:"1" });
  assert.deepEqual((await revision(1)).lines[1].group.parts.map(p=>p.unitCost),materialSnapshot);
  assert.equal((await revision(2)).lines[1].extendedCost,"267.00");
  console.log("PASS: Workspace group creation, one-line pricing, process observations and immutable material revisions.");
};
