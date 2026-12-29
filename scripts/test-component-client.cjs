"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const root = path.resolve(__dirname, "..");
const originalFetch = globalThis.fetch;
const loaded = new Map();

let passed = 0;
let requests = [];

function loadClientModule(name) {
  if (loaded.has(name)) return loaded.get(name);

  const allowed = [
    "componentClient",
    "componentClientTypes",
  ];

  if (!allowed.includes(name)) {
    throw new Error("Unexpected client dependency: " + name);
  }

  const filename = path.join(
    root,
    "src",
    "lib",
    "engineering",
    name + ".ts",
  );

  const source = fs.readFileSync(filename, "utf8");

  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
    reportDiagnostics: true,
    fileName: filename,
  });

  const errors = (compiled.diagnostics || []).filter(
    item => item.category === ts.DiagnosticCategory.Error,
  );

  assert.equal(errors.length, 0);

  const testModule = { exports: {} };

  const restrictedRequire = dependency => {
    if (dependency === "./componentClientTypes") {
      return loadClientModule("componentClientTypes");
    }

    throw new Error(
      "Unexpected runtime dependency: " + dependency,
    );
  };

  const execute = new Function(
    "require",
    "module",
    "exports",
    compiled.outputText,
  );

  execute(
    restrictedRequire,
    testModule,
    testModule.exports,
  );

  loaded.set(name, testModule.exports);

  return testModule.exports;
}

const client = loadClientModule("componentClient");

const {
  ComponentClientError,
  listComponents,
  getComponent,
  getComponentRevision,
  prepareComponentCommand,
  submitComponentCommand,
} = client;

const workspaceId = "11111111-1111-4111-8111-111111111111";
const projectId = "22222222-2222-4222-8222-222222222222";
const componentId = "33333333-3333-4333-8333-333333333333";
const requestId = "44444444-4444-4444-8444-444444444444";
const revisionId = "55555555-5555-4555-8555-555555555555";
const eventId = "66666666-6666-4666-8666-666666666666";
const actor = "77777777-7777-4777-8777-777777777777";

const scope = { workspaceId, projectId };

const specification = {
  componentKind: "part",
  title: "Countertop",
  category: null,
  description: null,
  technicalNotes: null,
  length: "96.000000",
  width: "30.000000",
  thicknessDepth: "1.500000",
  dimensionUnit: "in",
  dimensionalTolerance: "0.031250",
  parentComponentId: null,
  drawings: [],
  materials: [],
  sources: [],
};

const summary = {
  componentId,
  componentNumber: "PRT-001",
  title: "Countertop",
  componentKind: "part",
  parentComponentId: null,
  archived: false,
  eventNo: 3,
  revisionNo: 2,
};

const snapshot = {
  componentId,
  componentNumber: "PRT-001",
  revisionNo: 2,
  revisionId,
  specification,
};

const historyEvent = {
  eventNo: 3,
  eventId,
  revisionNo: 2,
  kind: "restore",
  actor,
  reason: "Restore component",
  recordedAt: "2026-12-26T12:00:00.000Z",
};

function listResponse(overrides = {}) {
  return {
    mode: "list",
    canWrite: true,
    items: [summary],
    nextAfterNumber: null,
    ...overrides,
  };
}

function detailResponse(overrides = {}) {
  return {
    mode: "detail",
    canWrite: true,
    component: {
      ...snapshot,
      eventNo: 3,
      archived: false,
    },
    events: [historyEvent],
    nextBeforeEventNo: null,
    ...overrides,
  };
}

function mock(body, status = 200) {
  requests = [];

  globalThis.fetch = async (url, init) => {
    requests.push({ url, init });

    return new Response(JSON.stringify(body), {
      status,
      headers: {
        "Content-Type": "application/json",
      },
    });
  };
}

function mockFailure() {
  requests = [];

  globalThis.fetch = async (url, init) => {
    requests.push({ url, init });
    throw new TypeError("Simulated network failure");
  };
}

function lastRequest() {
  assert.equal(requests.length, 1);
  return requests[0];
}

function params() {
  return new URL(
    lastRequest().url,
    "http://localhost",
  ).searchParams;
}

async function expectError(
  operation,
  status,
  uncertain = false,
) {
  await assert.rejects(operation, error => {
    assert.ok(error instanceof ComponentClientError);
    assert.equal(error.status, status);
    assert.equal(error.outcomeUncertain, uncertain);
    return true;
  });
}

async function test(name, fn) {
  await fn();
  passed++;
  console.log("PASS: " + name);
}

function command(kind = "register") {
  const payload = {
    expectedEventNo: kind === "register" ? 0 : 3,
    expectedRevisionNo: kind === "register" ? 0 : 2,
    reason: "Regression test",
  };

  if (kind === "register") {
    payload.componentNumber = "PRT-001";
    payload.specification = structuredClone(specification);
  }

  if (kind === "revise") {
    payload.specification = structuredClone(specification);
  }

  return {
    ...scope,
    componentId,
    requestId,
    kind,
    payload,
  };
}

function writeResponse(
  kind,
  eventNo,
  revisionNo,
  replayed = false,
) {
  return {
    eventId,
    componentId,
    eventNo,
    revisionNo,
    kind,
    replayed,
  };
}

async function main() {

  await test("Valid component list", async () => {
    mock(listResponse());

    const result = await listComponents(scope);

    assert.equal(result.items.length, 1);
    assert.equal(result.canWrite, true);
    assert.equal(result.items[0].componentId, componentId);
    assert.equal(lastRequest().init.method, "GET");
  });

  await test("Empty component list", async () => {
    mock(listResponse({ items: [] }));

    const result = await listComponents(scope);

    assert.deepEqual(result.items, []);
  });

  for (const state of ["active", "archived", "all"]) {

    await test("Lifecycle filter: " + state, async () => {
      mock(listResponse());

      await listComponents({ ...scope, state });

      assert.equal(params().get("state"), state);
    });
  }

  await test("Workspace and project scope", async () => {
    mock(listResponse());

    await listComponents(scope);

    assert.equal(params().get("workspaceId"), workspaceId);
    assert.equal(params().get("projectId"), projectId);
  });

  await test("List pagination cursor", async () => {
    mock(listResponse({
      nextAfterNumber: "PRT-002",
    }));

    const result = await listComponents({
      ...scope,
      afterNumber: "PRT-001",
    });

    assert.equal(params().get("afterNumber"), "PRT-001");
    assert.equal(result.nextAfterNumber, "PRT-002");
  });

  await test("Read-only authorization response", async () => {
    mock(listResponse({ canWrite: false }));

    const result = await listComponents(scope);

    assert.equal(result.canWrite, false);
  });

  await test("Same-origin request security", async () => {
    mock(listResponse());

    await listComponents(scope);

    const { init } = lastRequest();

    assert.equal(init.credentials, "same-origin");
    assert.equal(init.cache, "no-store");
    assert.equal(init.redirect, "error");
  });

  await test("Invalid scope rejected locally", async () => {
    mock(listResponse());

    await expectError(
      () => listComponents({
        ...scope,
        workspaceId: "invalid",
      }),
      400,
    );

    assert.equal(requests.length, 0);
  });

  await test("Invalid lifecycle filter", async () => {
    mock(listResponse());

    await expectError(
      () => listComponents({
        ...scope,
        state: "deleted",
      }),
      400,
    );

    assert.equal(requests.length, 0);
  });

  await test("Invalid component cursor", async () => {
    mock(listResponse());

    await expectError(
      () => listComponents({
        ...scope,
        afterNumber: "invalid cursor",
      }),
      400,
    );

    assert.equal(requests.length, 0);
  });

  await test("Valid component detail", async () => {
    mock(detailResponse());

    const result = await getComponent({
      ...scope,
      componentId,
    });

    assert.equal(result.component.componentId, componentId);
    assert.equal(result.component.eventNo, 3);
    assert.equal(result.component.revisionNo, 2);
    assert.equal(params().get("componentId"), componentId);
  });

  await test("Exact decimal string preservation", async () => {
    mock(detailResponse());

    const result = await getComponent({
      ...scope,
      componentId,
    });

    assert.equal(
      result.component.specification.length,
      "96.000000",
    );

    assert.equal(
      result.component.specification.dimensionalTolerance,
      "0.031250",
    );
  });

  await test("Event history pagination", async () => {
    mock(detailResponse());

    await getComponent({
      ...scope,
      componentId,
      beforeEventNo: 4,
    });

    assert.equal(params().get("beforeEventNo"), "4");
  });

  await test("Historical revision retrieval", async () => {
    mock({
      mode: "revision",
      snapshot,
    });

    const result = await getComponentRevision({
      ...scope,
      componentId,
      revisionNo: 2,
    });

    assert.equal(result.snapshot.revisionNo, 2);
    assert.equal(params().get("revisionNo"), "2");
    assert.equal(params().has("beforeEventNo"), false);
  });

  await test("Mismatched historical revision rejected", async () => {
    mock({
      mode: "revision",
      snapshot,
    });

    await expectError(
      () => getComponentRevision({
        ...scope,
        componentId,
        revisionNo: 1,
      }),
      502,
    );
  });

  await test("Mismatched component identity rejected", async () => {
    mock(detailResponse({
      component: {
        ...snapshot,
        componentId: requestId,
        eventNo: 3,
        archived: false,
      },
    }));

    await expectError(
      () => getComponent({ ...scope, componentId }),
      502,
    );
  });

  await test("Malformed list response rejected", async () => {
    mock({ mode: "list", items: [] });

    await expectError(
      () => listComponents(scope),
      502,
    );
  });

  await test("Oversized list page rejected", async () => {
    mock(listResponse({
      items: Array.from({ length: 51 }, () => summary),
    }));

    await expectError(
      () => listComponents(scope),
      502,
    );
  });

  await test("Invalid event counters rejected", async () => {
    mock(listResponse({
      items: [{
        ...summary,
        eventNo: 1,
        revisionNo: 2,
      }],
    }));

    await expectError(
      () => listComponents(scope),
      502,
    );
  });

  await test("Malformed JSON rejected", async () => {
    globalThis.fetch = async () =>
      new Response("not valid JSON", { status: 200 });

    await expectError(
      () => listComponents(scope),
      502,
    );
  });

  for (const status of [
    400, 401, 403, 404, 409, 413, 415, 500, 503,
  ]) {

    await test("HTTP error mapping: " + status, async () => {
      mock({ error: "Simulated failure" }, status);

      await expectError(
        () => listComponents(scope),
        status,
      );

      assert.equal(requests.length, 1);
    });
  }

  await test("Prepared command is immutable", async () => {
    const input = command();
    const prepared = prepareComponentCommand(input);

    assert.ok(Object.isFrozen(prepared));

    input.payload.reason = "Changed after preparation";

    assert.equal(
      JSON.parse(prepared.body).payload.reason,
      "Regression test",
    );
  });

  await test("Registration initial counters required", async () => {
    const input = command();

    input.payload.expectedEventNo = 1;

    assert.throws(
      () => prepareComponentCommand(input),
      error => error.status === 400,
    );
  });

  await test("Existing component counters required", async () => {
    const input = command("revise");

    input.payload.expectedEventNo = 0;
    input.payload.expectedRevisionNo = 0;

    assert.throws(
      () => prepareComponentCommand(input),
      error => error.status === 400,
    );
  });

  await test("Oversized command rejected locally", async () => {
    const input = command();

    input.payload.reason = "x".repeat(70000);

    assert.throws(
      () => prepareComponentCommand(input),
      error => error.status === 413,
    );
  });

  for (const [kind, eventNo, revisionNo] of [
    ["register", 1, 1],
    ["revise", 4, 3],
    ["archive", 4, 2],
    ["restore", 4, 2],
  ]) {

    await test("Command submission: " + kind, async () => {
      const prepared = prepareComponentCommand(command(kind));

      mock(
        writeResponse(kind, eventNo, revisionNo),
        201,
      );

      const result = await submitComponentCommand(prepared);

      assert.equal(result.eventNo, eventNo);
      assert.equal(result.revisionNo, revisionNo);
      assert.equal(result.replayed, false);

      const { init } = lastRequest();

      assert.equal(init.method, "POST");
      assert.equal(init.body, prepared.body);

      assert.equal(
        init.headers["Content-Type"],
        "application/json; charset=utf-8",
      );
    });
  }

  await test("Explicit exact-request replay", async () => {
    const prepared = prepareComponentCommand(command());

    mock(writeResponse("register", 1, 1), 201);

    await submitComponentCommand(prepared);

    const originalBody = lastRequest().init.body;

    mock(writeResponse("register", 1, 1, true), 200);

    const replay = await submitComponentCommand(prepared);

    assert.equal(replay.replayed, true);
    assert.equal(lastRequest().init.body, originalBody);
    assert.equal(
      JSON.parse(originalBody).requestId,
      requestId,
    );
  });

  await test("Stale command conflict is not retried", async () => {
    mock({ error: "Conflict" }, 409);

    await expectError(
      () => submitComponentCommand(
        prepareComponentCommand(command("revise")),
      ),
      409,
    );

    assert.equal(requests.length, 1);
  });

  await test("Network write failure is uncertain", async () => {
    mockFailure();

    await expectError(
      () => submitComponentCommand(
        prepareComponentCommand(command()),
      ),
      0,
      true,
    );

    assert.equal(requests.length, 1);
  });

  await test("Network read failure is not a write uncertainty", async () => {
    mockFailure();

    await expectError(
      () => listComponents(scope),
      0,
      false,
    );

    assert.equal(requests.length, 1);
  });

  await test("HTTP 500 write outcome is uncertain", async () => {
    mock({ error: "Failure" }, 500);

    await expectError(
      () => submitComponentCommand(
        prepareComponentCommand(command()),
      ),
      500,
      true,
    );

    assert.equal(requests.length, 1);
  });

  await test("Unexpected write counters are rejected", async () => {
    mock(writeResponse("register", 2, 1), 201);

    await expectError(
      () => submitComponentCommand(
        prepareComponentCommand(command()),
      ),
      502,
      true,
    );
  });

  await test("Unexpected replay status is rejected", async () => {
    mock(writeResponse("register", 1, 1, true), 201);

    await expectError(
      () => submitComponentCommand(
        prepareComponentCommand(command()),
      ),
      502,
      true,
    );
  });

  await test("Read cancellation propagates", async () => {
    const controller = new AbortController();

    requests = [];

    globalThis.fetch = async (url, init) => {
      requests.push({ url, init });

      assert.equal(init.signal, controller.signal);

      controller.abort();

      throw new DOMException("Aborted", "AbortError");
    };

    await assert.rejects(
      () => listComponents(scope, controller.signal),
      error => error.name === "AbortError",
    );

    assert.equal(requests.length, 1);
  });

  await test("Write cancellation remains uncertain", async () => {
    const controller = new AbortController();

    requests = [];

    globalThis.fetch = async (url, init) => {
      requests.push({ url, init });

      assert.equal(init.signal, controller.signal);

      controller.abort();

      throw new DOMException("Aborted", "AbortError");
    };

    await expectError(
      () => submitComponentCommand(
        prepareComponentCommand(command()),
        controller.signal,
      ),
      0,
      true,
    );

    assert.equal(requests.length, 1);
  });

  console.log("\n===== CLIENT REGRESSION SUMMARY =====");
  console.log("Tests passed: " + passed);
  console.log("Real HTTP requests: 0");
  console.log("Database connections: 0");
  console.log("Automatic command retries: 0");
  console.log("PASS: Component API client regression");
}

main()
  .catch(error => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    globalThis.fetch = originalFetch;
  });
