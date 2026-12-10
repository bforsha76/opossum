const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");

const filename = path.resolve("scripts/test-estimate-revision-history.cjs");
let source = fs.readFileSync(filename, "utf8");
const start = source.indexOf("function loadRoute(");
const end = source.indexOf("async function run()", start);
const marker = '    await client.query("SET CONSTRAINTS ALL IMMEDIATE");';
if (start < 0 || end < 0 || source.split(marker).length !== 2) {
  throw new Error("The existing regression script differs from the expected version.");
}

function loadRoute(client, userId) {
  const cache = new Map();
  let currentRequest;
  const db = { db: client };

  function load(file) {
    file = path.resolve(file);
    if (cache.has(file)) return cache.get(file);
    const exports = {};
    cache.set(file, exports);
    const js = ts.transpileModule(fs.readFileSync(file, "utf8"), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true
      }
    }).outputText;
    function resolveImport(name) {
      if (name === "server-only") return {};
      if (name === "next/server") return next;
      if (name === "next/headers") return { cookies: async () => currentRequest.cookies };
      if (name === "@/lib/db") return db;
      if (name === "@/lib/database") return { withTransaction: async work => {
        await client.query("SAVEPOINT estimate_write");
        try {
          const value = await work(client);
          await client.query("RELEASE SAVEPOINT estimate_write");
          return value;
        } catch (error) {
          await client.query("ROLLBACK TO SAVEPOINT estimate_write");
          await client.query("RELEASE SAVEPOINT estimate_write");
          throw error;
        }
      }};
      if (name === "crypto" || name.startsWith("node:")) return require(name);
      if (name.startsWith("@/")) return load(path.join("src", name.slice(2) + ".ts"));
      if (name.startsWith(".")) return load(path.resolve(path.dirname(file), name + ".ts"));
      throw new Error("Unexpected import in test: " + name);
    }
    new Function("require", "exports", js)(resolveImport, exports);
    return exports;
  }

  const sessions = load("src/lib/auth/sessionService.ts");
  const { SESSION_COOKIE_NAME } = load("src/lib/auth/sessionCookies.ts");
  const handlers = load("src/app/api/estimates/route.ts");
  let primarySession;

  async function call(method, request, token) {
    currentRequest = request;
    try {
      request.cookies.set(SESSION_COOKIE_NAME, token);
      return await handlers[method](request);
    } finally {
      currentRequest = undefined;
    }
  }

  const route = { sessions, call };
  for (const method of ["GET", "POST", "PATCH"]) {
    route[method] = async request => {
      primarySession ??= await sessions.createSession(userId);
      return call(method, request, primarySession.token);
    };
  }
  return route;
}

source = source.slice(0, start) + loadRoute.toString() + "\n\n" + source.slice(end);

// The existing fixture creates an owner. Exercise the same saves as a manager.
const routeMarker = "const route = loadRoute(client, actor);";
if (source.split(routeMarker).length !== 2) throw new Error("Manager fixture anchor missing.");
source = source.replace(routeMarker, `
    const managerMembership = await client.query(
      "UPDATE public.workspace_members SET role='manager' WHERE workspace_id=$1 AND user_id=$2 RETURNING role",
      [workspaceId, actor]
    );
    assert.equal(managerMembership.rows[0]?.role, "manager");
    ${routeMarker}
`);

const checks = `
    console.log("PASS: Manager created, edited, and reopened both revisions using a real session.");

    const otherWorkspace = randomUUID();
    await client.query("INSERT INTO public.workspaces (id,name,slug) VALUES ($1,'Other QA',$2)",
      [otherWorkspace, "qa-" + otherWorkspace]);

    async function newUser(role, workspace) {
      const id = randomUUID();
      await client.query("INSERT INTO public.users (id,email,display_name) VALUES ($1,$2,$3)",
        [id, id + "@example.invalid", "QA " + role]);
      await client.query("INSERT INTO public.workspace_members (workspace_id,user_id,role) VALUES ($1,$2,$3)",
        [workspace, id, role]);
      return (await route.sessions.createSession(id)).token;
    }

    const viewer = await newUser("viewer", workspaceId);
    const outsider = await newUser("manager", otherWorkspace);
    const revoked = await newUser("manager", workspaceId);
    const editBody = {
      workspaceId, projectId, estimateId: created.id, expectedRevision: "2",
      title: "Rejected edit", status: "draft", overheadPercent: "10", markupPercent: "20",
      lines: [{category:"labor", description:"Shop labor", quantity:"1", unit:"hr", unitCost:"1.00"}]
    };

    async function readAs(token, workspace, revision, status) {
      const params = new URLSearchParams({workspaceId: workspace});
      if (revision) {
        params.set("estimateId", created.id);
        params.set("revision", revision);
      }
      const res = await route.call("GET", new next.NextRequest(endpoint + "?" + params), token);
      const body = await res.json();
      assert.equal(res.status, status, "GET " + (revision || "list") + ": " + JSON.stringify(body));
      if (status !== 200) {
        assert.ok(!body.estimate && !body.estimates, "Denied read returned estimate data");
      } else if (revision) {
        assert.equal(body.estimate.id, created.id);
        assert.equal(body.estimate.revision, revision);
      } else {
        assert.ok(body.estimates.some(row => row.id === created.id));
      }
    }

    async function deniedWrite(token, method, status) {
      const res = await route.call(method, new next.NextRequest(endpoint, {
        method, headers: {origin, "content-type":"application/json"}, body: JSON.stringify(editBody)
      }), token);
      assert.equal(res.status, status, method + ": " + JSON.stringify(await res.json()));
    }

    for (const rev of [null, "1", "2"]) await readAs(viewer, workspaceId, rev, 200);
    for (const method of ["POST", "PATCH"]) await deniedWrite(viewer, method, 403);
    console.log("PASS: Viewer read current and historical quotes; create and edit returned 403.");

    for (const rev of [null, "1", "2"]) await readAs(outsider, workspaceId, rev, 403);
    for (const rev of ["1", "2"]) await readAs(outsider, otherWorkspace, rev, 404);
    await deniedWrite(outsider, "PATCH", 403);
    console.log("PASS: Other-workspace manager could neither retrieve the quote by ID nor edit it.");

    await readAs(revoked, workspaceId, "1", 200);
    assert.equal(await route.sessions.revokeSession(revoked), true);
    for (const rev of [null, "1", "2"]) await readAs(revoked, workspaceId, rev, 401);
    await deniedWrite(revoked, "PATCH", 401);
    console.log("PASS: The same session worked before revocation and returned 401 afterward.");

    const final = await client.query(
      "SELECT title, revision::text, estimated_price::text AS price FROM public.estimate_records WHERE workspace_id=$1 AND record_id=$2",
      [workspaceId, created.id]
    );
    assert.deepEqual(final.rows, [{title:"QA labor", revision:"2", price:"330.00"}]);
    console.log("PASS: Rejected writes left the original quote at revision 2 and $330.00.");
`;

source = source.replace(marker, () => checks + "\n" + marker);
const test = new Module(filename, module);
test.filename = filename;
test.paths = Module._nodeModulePaths(path.dirname(filename));
test._compile(source, filename);
