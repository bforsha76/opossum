"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const http = require("node:http");
const { connectOpenPdfStudio } =
    require("../../scripts/integrations/open-pdf-studio/client.cjs");

const names = [
    "app_list_tabs", "app_get_page_count", "app_list_annotations",
    "app_get_takeoff", "app_list_layers"
];

function catalog() {
    return {
        tools: [
            ...names.map(name => ({
                name,
                inputSchema: { type: "object" },
                annotations: { readOnlyHint: true }
            })),
            { name: "app_save_pdf", annotations: { readOnlyHint: false } }
        ]
    };
}

const payloads = {
    app_list_tabs: { ok: true, tabs: [{ id: "synthetic" }] },
    app_get_page_count: { ok: true, currentPage: 1, pageCount: 12 },
    app_list_annotations: { ok: true, count: 1, annotations: [{ id: "test" }] },
    app_get_takeoff: { ok: true, schedules: [] },
    app_list_layers: { ok: true, count: 1, layers: [{ id: "default" }] }
};

function normalResult(call) {
    if (call.method === "initialize") {
        return {
            protocolVersion: "2025-03-26",
            serverInfo: { name: "open-pdf-studio", version: "2026.52.7" },
            capabilities: { tools: { listChanged: false } }
        };
    }
    if (call.method === "tools/list") return catalog();
    assert.equal(call.method, "tools/call");
    assert.ok(names.includes(call.params.name), "Unexpected tool");
    assert.deepEqual(call.params.arguments, {});
    return {
        isError: false,
        content: [{ type: "text", text: JSON.stringify(payloads[call.params.name]) }]
    };
}

// Mock the Node HTTP boundary. No real sockets, documents, or provider access.
function mockHttp(t, alter = () => ({})) {
    const calls = [];
    t.mock.method(http, "request", (options, callback) => {
        assert.equal(options.hostname, "127.0.0.1");
        assert.equal(options.port, 9223);
        assert.equal(options.path, "/mcp");
        assert.equal(options.method, "POST");
        assert.equal(options.agent, false);
        const req = new EventEmitter();
        req.destroy = () => {};
        req.end = body => {
            assert.equal(options.headers["Content-Length"], body.length);
            const call = JSON.parse(body.toString("utf8"));
            assert.equal(call.jsonrpc, "2.0");
            calls.push(call);
            const result = normalResult(call);
            const change = alter(call, result) || {};
            queueMicrotask(() => {
                if (change.network) {
                    req.emit("error", new Error("synthetic"));
                    return;
                }
                const response = new EventEmitter();
                response.statusCode = change.status ?? 200;
                response.destroy = () => {};
                callback(response);
                if (change.aborted) {
                    response.emit("aborted");
                    return;
                }
                const body = change.body ?? JSON.stringify({
                    jsonrpc: "2.0",
                    id: change.id ?? call.id,
                    result: change.result ?? result
                });
                response.emit("data", Buffer.from(body));
                response.emit("end");
            });
        };
        return req;
    });
    return calls;
}

test("five explicit read-only operations, fixed endpoint, no generic command API", async t => {
    const calls = mockHttp(t);
    const client = await connectOpenPdfStudio();
    assert.equal(client.server.version, "2026.52.7");
    assert.equal(client.server.discoveredTools, 6);
    assert.ok(Object.isFrozen(client));
    assert.equal(client.callTool, undefined);
    assert.equal(client.savePdf, undefined);
    await client.listTabs();
    assert.equal((await client.getPageCount()).pageCount, 12);
    assert.equal((await client.listAnnotations()).count, 1);
    assert.equal((await client.getTakeoff()).schedules.length, 0);
    assert.equal((await client.listLayers()).count, 1);
    assert.deepEqual(calls.slice(2).map(call => call.params.name), names);
    assert.deepEqual(calls.map(call => call.id), [1, 2, 3, 4, 5, 6, 7]);
});

test("rejects incompatible server", async t => {
    mockHttp(t, (call, result) => call.method === "initialize" ?
        { result: { ...result, serverInfo: { name: "wrong", version: "1" } } } : {});
    await assert.rejects(connectOpenPdfStudio(), { code: "INCOMPATIBLE_SERVER" });
});

test("rejects incompatible protocol", async t => {
    mockHttp(t, (call, result) => call.method === "initialize" ?
        { result: { ...result, protocolVersion: "other" } } : {});
    await assert.rejects(connectOpenPdfStudio(), { code: "INCOMPATIBLE_SERVER" });
});

for (const [title, modify] of [
    ["missing allowlisted tool", tools => tools.shift()],
    ["explicitly mutating tool", tools => { tools[0].annotations.readOnlyHint = false; }],
    ["missing read-only hint", tools => { delete tools[0].annotations; }],
    ["required input", tools => { tools[0].inputSchema.required = ["path"]; }],
    ["duplicate tool", tools => tools.push(tools[0])]
]) {
    test("rejects " + title, async t => {
        mockHttp(t, (call, result) => {
            if (call.method === "tools/list") modify(result.tools);
            return {};
        });
        await assert.rejects(connectOpenPdfStudio(), { code: "UNSAFE_TOOL_CATALOG" });
    });
}

test("rejects paginated/incomplete catalog", async t => {
    mockHttp(t, (call, result) => call.method === "tools/list" ?
        { result: { ...result, nextCursor: "next" } } : {});
    await assert.rejects(connectOpenPdfStudio(), { code: "INCOMPATIBLE_CATALOG" });
});

test("rejects wrong RPC identity", async t => {
    mockHttp(t, call => ({ id: call.id + 1 }));
    await assert.rejects(connectOpenPdfStudio(), { code: "INVALID_RESPONSE" });
});

test("refuses HTTP redirect without following it", async t => {
    const calls = mockHttp(t, () => ({ status: 302 }));
    await assert.rejects(connectOpenPdfStudio(), { code: "HTTP_STATUS" });
    assert.equal(calls.length, 1);
});

test("rejects network failure", async t => {
    mockHttp(t, () => ({ network: true }));
    await assert.rejects(connectOpenPdfStudio(), { code: "NETWORK" });
});

test("rejects interrupted response", async t => {
    mockHttp(t, () => ({ aborted: true }));
    await assert.rejects(connectOpenPdfStudio(), { code: "NETWORK" });
});

test("rejects malformed response JSON", async t => {
    mockHttp(t, () => ({ body: "not json" }));
    await assert.rejects(connectOpenPdfStudio(), { code: "INVALID_RESPONSE" });
});

test("rejects oversized response", async t => {
    mockHttp(t, () => ({ body: "x".repeat(8 * 1024 * 1024 + 1) }));
    await assert.rejects(connectOpenPdfStudio(), { code: "RESPONSE_LIMIT" });
});

test("rejects provider tool error without leaking raw payload", async t => {
    mockHttp(t, call => call.method === "tools/call" ?
        { result: { isError: true, content: [{ type: "text", text: "private detail" }] } } : {});
    const client = await connectOpenPdfStudio();
    await assert.rejects(client.getTakeoff(), error =>
        error.code === "TOOL_ERROR" && !error.message.includes("private detail"));
});

test("rejects ok:false inner payload", async t => {
    mockHttp(t, call => call.method === "tools/call" ?
        { result: { content: [{ type: "text", text: '{"ok":false}' }] } } : {});
    const client = await connectOpenPdfStudio();
    await assert.rejects(client.listTabs(), { code: "TOOL_ERROR" });
});

test("rejects invalid annotation count", async t => {
    mockHttp(t, call => call.method === "tools/call" ?
        { result: { content: [{ type: "text", text: '{"ok":true,"count":2,"annotations":[]}' }] } } : {});
    const client = await connectOpenPdfStudio();
    await assert.rejects(client.listAnnotations(), { code: "INVALID_RESPONSE" });
});

test("rejects invalid current page", async t => {
    mockHttp(t, call => call.method === "tools/call" ?
        { result: { content: [{ type: "text", text: '{"ok":true,"pageCount":2,"currentPage":3}' }] } } : {});
    const client = await connectOpenPdfStudio();
    await assert.rejects(client.getPageCount(), { code: "INVALID_RESPONSE" });
});

test("rejects invalid takeoff collection", async t => {
    mockHttp(t, call => call.method === "tools/call" ?
        { result: { content: [{ type: "text", text: '{"ok":true,"schedules":null}' }] } } : {});
    const client = await connectOpenPdfStudio();
    await assert.rejects(client.getTakeoff(), { code: "INVALID_RESPONSE" });
});
