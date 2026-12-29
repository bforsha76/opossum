"use strict";

// INT-OPS.1A.1: local development only. No HTTP listener, file writes,
// database access, credentials, configurable remote URL, or mutation tools.
const http = require("node:http");

const HOST = "127.0.0.1";
const PORT = 9223;
const PATH = "/mcp";
const PROTOCOL = "2025-03-26";
const TIMEOUT_MS = 15_000;
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

const TOOLS = Object.freeze({
    listTabs: "app_list_tabs",
    getPageCount: "app_get_page_count",
    listAnnotations: "app_list_annotations",
    getTakeoff: "app_get_takeoff",
    listLayers: "app_list_layers"
});

class ConnectorError extends Error {
    constructor(code, message) {
        super(message);
        this.name = "OpenPdfStudioConnectorError";
        this.code = code;
    }
}

const invalid = message => new ConnectorError("INVALID_RESPONSE", message);
const object = value => value !== null && typeof value === "object" &&
    !Array.isArray(value);
const integer = value => Number.isSafeInteger(value) && value >= 0;

// Private transport: only this module can choose wire methods/parameters.
function createRpc() {
    let nextId = 0;
    return (method, params) => {
        const id = ++nextId;
        const body = Buffer.from(JSON.stringify({
            jsonrpc: "2.0", id, method, params
        }), "utf8");

        return new Promise((resolve, reject) => {
            let finished = false;
            let request;
            const timer = setTimeout(() => {
                settle(new ConnectorError("TIMEOUT", "Local MCP request timed out."));
                request?.destroy();
            }, TIMEOUT_MS);

            function settle(error, result) {
                if (finished) return;
                finished = true;
                clearTimeout(timer);
                if (error) reject(error);
                else resolve(result);
            }

            try {
                request = http.request({
                    hostname: HOST,
                    port: PORT,
                    path: PATH,
                    method: "POST",
                    agent: false,
                    headers: {
                        "Content-Type": "application/json",
                        "Accept": "application/json",
                        "Content-Length": body.length
                    }
                }, response => {
                    response.on("error", () => settle(new ConnectorError(
                        "NETWORK", "Local MCP response failed."
                    )));
                    response.on("aborted", () => settle(new ConnectorError(
                        "NETWORK", "Local MCP response was interrupted."
                    )));
                    if (finished) {
                        response.destroy();
                        return;
                    }
                    if (response.statusCode !== 200) {
                        settle(new ConnectorError("HTTP_STATUS",
                            "Unexpected local MCP HTTP status: " + response.statusCode));
                        response.destroy();
                        return;
                    }

                    let bytes = 0;
                    const chunks = [];
                    response.on("data", chunk => {
                        if (finished) return;
                        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
                        bytes += buffer.length;
                        if (bytes > MAX_RESPONSE_BYTES) {
                            settle(new ConnectorError("RESPONSE_LIMIT",
                                "Local MCP response exceeded the size limit."));
                            response.destroy();
                            return;
                        }
                        chunks.push(buffer);
                    });
                    response.on("end", () => {
                        if (finished) return;
                        try {
                            const message = JSON.parse(Buffer.concat(chunks).toString("utf8"));
                            if (!object(message) || message.jsonrpc !== "2.0" ||
                                message.id !== id) {
                                throw invalid("Invalid JSON-RPC response identity.");
                            }
                            if (Object.hasOwn(message, "error")) {
                                // Do not put potentially sensitive provider payloads in logs.
                                throw new ConnectorError("RPC_ERROR", "Local MCP returned an RPC error.");
                            }
                            if (!object(message.result)) throw invalid("Missing MCP result object.");
                            settle(null, message.result);
                        } catch (error) {
                            settle(error instanceof ConnectorError ? error :
                                invalid("Local MCP response is not valid JSON."));
                        }
                    });
                });
                request.on("error", () => settle(new ConnectorError(
                    "NETWORK", "Unable to communicate with the local Open PDF Studio service."
                )));
                request.end(body);
            } catch {
                settle(new ConnectorError("NETWORK", "Unable to start a local MCP request."));
                request?.destroy();
            }
        });
    };
}

function parseToolResult(tool, result) {
    if (result.isError === true) {
        throw new ConnectorError("TOOL_ERROR", "Read-only tool failed: " + tool);
    }
    if (!Array.isArray(result.content) || result.content.length !== 1 ||
        result.content[0]?.type !== "text" ||
        typeof result.content[0].text !== "string") {
        throw invalid("Unexpected tool response envelope: " + tool);
    }
    let payload;
    try {
        payload = JSON.parse(result.content[0].text);
    } catch {
        throw invalid("Tool payload is not JSON: " + tool);
    }
    if (!object(payload)) throw invalid("Tool payload is not an object: " + tool);
    if (payload.ok !== true) {
        throw new ConnectorError("TOOL_ERROR", "Tool did not report success: " + tool);
    }
    if (tool === TOOLS.getPageCount &&
        (!integer(payload.pageCount) || payload.pageCount < 1 ||
         !integer(payload.currentPage) || payload.currentPage < 1 ||
         payload.currentPage > payload.pageCount)) {
        throw invalid("Invalid document page metadata.");
    }
    if (tool === TOOLS.listAnnotations &&
        (!Array.isArray(payload.annotations) || payload.count !== payload.annotations.length)) {
        throw invalid("Invalid annotation collection.");
    }
    if (tool === TOOLS.listLayers &&
        (!Array.isArray(payload.layers) || payload.count !== payload.layers.length)) {
        throw invalid("Invalid layer collection.");
    }
    if (tool === TOOLS.getTakeoff && !Array.isArray(payload.schedules)) {
        throw invalid("Invalid takeoff schedule collection.");
    }
    return payload;
}

async function connectOpenPdfStudio() {
    const rpc = createRpc();
    const info = await rpc("initialize", {
        protocolVersion: PROTOCOL,
        capabilities: {},
        clientInfo: { name: "OPOSSUM-CORE", version: "0.1.0" }
    });

    // This is the specific desktop protocol observed in the user's installed
    // build, not a general-purpose MCP client or a provider identity proof.
    if (info.protocolVersion !== PROTOCOL ||
        info.serverInfo?.name !== "open-pdf-studio" ||
        typeof info.serverInfo?.version !== "string" ||
        !/^[0-9A-Za-z._-]{1,64}$/.test(info.serverInfo.version) ||
        !object(info.capabilities?.tools)) {
        throw new ConnectorError("INCOMPATIBLE_SERVER", "Unexpected local MCP server or protocol.");
    }

    // Use the desktop app's demonstrated direct request sequence.
    const catalog = await rpc("tools/list", {});
    if (!Array.isArray(catalog.tools) || catalog.nextCursor) {
        throw new ConnectorError("INCOMPATIBLE_CATALOG", "Incomplete or invalid local tool catalog.");
    }

    for (const name of Object.values(TOOLS)) {
        const matches = catalog.tools.filter(tool => tool?.name === name);
        const tool = matches[0];
        if (matches.length !== 1 || tool.annotations?.readOnlyHint !== true ||
            tool.inputSchema?.type !== "object" ||
            (tool.inputSchema.required !== undefined &&
              (!Array.isArray(tool.inputSchema.required) || tool.inputSchema.required.length > 0))) {
            throw new ConnectorError("UNSAFE_TOOL_CATALOG",
                "Missing, ambiguous, or incompatible read-only tool: " + name);
        }
    }

    const read = async name => parseToolResult(name, await rpc("tools/call", {
        name, arguments: {}
    }));

    // Only explicit wrappers are public. Neither arbitrary tool calling nor
    // arbitrary paths, arguments, endpoints, or credentials can be supplied.
    return Object.freeze({
        server: Object.freeze({
            name: info.serverInfo.name,
            version: info.serverInfo.version,
            protocolVersion: info.protocolVersion,
            discoveredTools: catalog.tools.length
        }),
        listTabs: () => read(TOOLS.listTabs),
        getPageCount: () => read(TOOLS.getPageCount),
        listAnnotations: () => read(TOOLS.listAnnotations),
        getTakeoff: () => read(TOOLS.getTakeoff),
        listLayers: () => read(TOOLS.listLayers)
    });
}

module.exports = Object.freeze({ connectOpenPdfStudio, ConnectorError });
