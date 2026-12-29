"use strict";



const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const { chromium } = require("playwright");

const root = process.cwd();

const workspaceId = "11111111-1111-4111-8111-111111111111";
const projectId = "22222222-2222-4222-8222-222222222222";
const otherProjectId = "33333333-3333-4333-8333-333333333333";

const assemblyId = "44444444-4444-4444-8444-444444444444";
const partId = "55555555-5555-4555-8555-555555555555";
const detailId = "66666666-6666-4666-8666-666666666666";
const missingParentId = "77777777-7777-4777-8777-777777777777";
const archivedId = "88888888-8888-4888-8888-888888888888";

const endpoint = "/api/engineering/components";

let passed = 0;
let mutationRequests = 0;
let unexpectedRequests = 0;

function pass(name) {
  passed += 1;
  console.log("PASS: " + name);
}

function compile(relativePath) {
  const source = fs.readFileSync(
    path.join(root, relativePath),
    "utf8",
  );

  return ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
  }).outputText;
}

function row(
  componentId,
  componentNumber,
  title,
  componentKind,
  parentComponentId = null,
  archived = false,
) {
  return {
    componentId,
    componentNumber,
    title,
    componentKind,
    parentComponentId,
    archived,
    eventNo: archived ? 2 : 1,
    revisionNo: 1,
  };
}

const assembly = row(
  assemblyId,
  "ASM-001",
  "Base Cabinet",
  "assembly",
);

const part = row(
  partId,
  "PRT-001",
  "Left Side Panel",
  "part",
  assemblyId,
);

const detail = row(
  detailId,
  "DTL-001",
  "Joinery Detail",
  "detail",
  missingParentId,
);

const archived = row(
  archivedId,
  "OLD-001",
  "Archived Panel",
  "part",
  null,
  true,
);

function response(items, nextAfterNumber = null, canWrite = true) {
  return {
    mode: "list",
    items,
    nextAfterNumber,
    canWrite,
  };
}

async function visible(locator) {
  await locator.waitFor({
    state: "visible",
    timeout: 10000,
  });
}

async function hidden(locator) {
  await locator.waitFor({
    state: "hidden",
    timeout: 10000,
  });
}

async function main() {
  const browser = await chromium.launch({ headless: true });

  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });

    const page = await context.newPage();

    const pageErrors = [];
    const requests = [];

    page.on("pageerror", error => {
      pageErrors.push(error.message);
    });

    let scenario = "populated";
    let delay = 0;

    const modules = {
      componentClientTypes: compile(
        "src/lib/engineering/componentClientTypes.ts",
      ),
      componentClient: compile(
        "src/lib/engineering/componentClient.ts",
      ),
      ComponentRegister: compile(
        "src/components/engineering/ComponentRegister.tsx",
      ),
    };

    // Serve only local test assets through Playwright interception.
    // No OPOSSUM application server is started.

    await context.route("**/*", async route => {
      const request = route.request();
      const url = new URL(request.url());

      if (url.origin !== "http://component-register.test") {
        unexpectedRequests += 1;
        await route.abort();
        return;
      }

      if (url.pathname === "/") {
        await route.fulfill({
          contentType: "text/html",
          body: `<!doctype html>
<html>
<head><meta charset="utf-8"></head>
<body><div id="root"></div></body>
</html>`,
        });
        return;
      }

      if (url.pathname !== endpoint) {
        unexpectedRequests += 1;
        await route.abort();
        return;
      }

      if (request.method() !== "GET") {
        mutationRequests += 1;
        await route.abort();
        return;
      }

      requests.push({
        workspaceId: url.searchParams.get("workspaceId"),
        projectId: url.searchParams.get("projectId"),
        state: url.searchParams.get("state"),
        afterNumber: url.searchParams.get("afterNumber"),
      });

      const selectedScenario = scenario;
      const selectedDelay = delay;

      if (selectedDelay) {
        await new Promise(resolve =>
          setTimeout(resolve, selectedDelay),
        );
      }

      let status = 200;
      let body;

      if (/^http-\d+$/.test(selectedScenario)) {
        status = Number(selectedScenario.slice(5));
        body = { error: "Simulated HTTP " + status };
      } else if (selectedScenario === "empty") {
        body = response([]);
      } else if (selectedScenario === "readonly") {
        body = response([assembly, part], null, false);
      } else if (selectedScenario === "pagination") {
        body = url.searchParams.get("afterNumber")
          ? response([part, detail])
          : response([assembly, part], "PRT-001");
      } else {
        const state = url.searchParams.get("state");

        body = response(
          state === "archived"
            ? [archived]
            : state === "all"
              ? [assembly, part, archived]
              : [assembly, part],
        );
      }

      try {
        await route.fulfill({
          status,
          contentType: "application/json",
          body: JSON.stringify(body),
        });
      } catch (error) {
        // An aborted or closed browser request may no longer
        // accept the simulated response.
        if (!selectedDelay) {
          throw error;
        }
      }
    });

    await page.goto("http://component-register.test/");

    // React 19 does not provide the old standalone UMD bundles.
    // Bundle the actual source with Next's installed webpack
    // distribution instead of relying on CDN scripts.

    const webpack = require("next/dist/compiled/webpack/webpack");

    if (typeof webpack.init === "function") {
      webpack.init();
    }

    const compiler = [
      webpack.webpack,
      webpack.default,
      webpack,
    ].find(candidate => typeof candidate === "function");

    if (!compiler) {
      throw new Error(
        "No compatible webpack compiler export was found. " +
        "Available exports: " + Object.keys(webpack).join(", "),
      );
    }

    console.log("PASS: Compatible webpack compiler resolved.");

    const os = require("node:os");
    const temp = fs.mkdtempSync(
      path.join(os.tmpdir(), "opossum-component-browser-"),
    );

    try {
      const entry = path.join(temp, "entry.cjs");

      const entrySource = `
const React = require(${JSON.stringify(require.resolve("react"))});
const { createRoot } = require(${JSON.stringify(require.resolve("react-dom/client"))});

const sources = ${JSON.stringify(modules)};
const cache = {};

function load(name) {
  if (cache[name]) return cache[name].exports;

  const testModule = { exports: {} };
  cache[name] = testModule;

  function localRequire(id) {
    if (id === "react") return React;

    if (id.endsWith("componentClientTypes")) {
      return load("componentClientTypes");
    }

    if (id.endsWith("componentClient")) {
      return load("componentClient");
    }

    throw Error("Unexpected browser dependency: " + id);
  }

  new Function(
    "require",
    "module",
    "exports",
    "React",
    sources[name],
  )(localRequire, testModule, testModule.exports, React);

  return testModule.exports;
}

const Register = load("ComponentRegister").default;
const app = createRoot(document.getElementById("root"));

window.mountRegister = function(projectId, projectName) {
  app.render(
    React.createElement(Register, {
      workspaceId: ${JSON.stringify(workspaceId)},
      projectId,
      projectName,
    }),
  );
};

window.mountRegister(
  ${JSON.stringify(projectId)},
  "Component Browser Test",
);
`;

      fs.writeFileSync(entry, entrySource, "utf8");

      await new Promise((resolve, reject) => {
        const build = compiler({
          mode: "development",
          target: "web",
          devtool: false,
          entry,
          output: {
            path: temp,
            filename: "bundle.js",
          },
        });

        build.run((error, stats) => {
          const failure =
            error ||
            (stats?.hasErrors()
              ? Error(stats.toString({ all: false, errors: true }))
              : null);

          build.close(closeError => {
            if (failure || closeError) {
              reject(failure || closeError);
            } else {
              resolve();
            }
          });
        });
      });

      await page.addScriptTag({
        path: path.join(temp, "bundle.js"),
      });

      // Load production CSS locally when available.
      const cssDirectory = path.join(
        root,
        ".next",
        "static",
        "chunks",
      );

      if (fs.existsSync(cssDirectory)) {
        for (const file of fs.readdirSync(cssDirectory)) {
          if (file.endsWith(".css")) {
            await page.addStyleTag({
              content: fs.readFileSync(
                path.join(cssDirectory, file),
                "utf8",
              ),
            });
          }
        }
      }

      const launch = page.getByRole("button", {
        name: "Component register",
        exact: true,
      });

      const dialog = page.getByRole("dialog", {
        name: "Component register",
      });

      const filter = dialog.getByLabel("Lifecycle status");
      const search = dialog.getByLabel("Search loaded components");

      const refresh = dialog.getByRole("button", {
        name: "Refresh register",
      });

      const close = dialog.getByRole("button", {
        name: "Close register",
      });

      const more = dialog.getByRole("button", {
        name: "Load more components",
      });

      const assemblyRow = dialog.getByRole("row").filter({
        hasText: "Base Cabinet",
      });

      const partRow = dialog.getByRole("row").filter({
        hasText: "Left Side Panel",
      });

      async function open() {
        await launch.click();
        await visible(dialog);
      }

      async function ready() {
        await dialog.locator(
          'section[aria-busy="false"]',
        ).waitFor();
      }

      delay = 500;

      await open();

      await visible(dialog.getByText(
        "Loading component register...",
        { exact: true },
      ));

      pass("Register launch and loading state");

      await visible(assemblyRow);
      await visible(partRow);
      await ready();

      delay = 0;

      assert.equal(
        requests.at(-1).workspaceId,
        workspaceId,
      );

      assert.equal(
        requests.at(-1).projectId,
        projectId,
      );

      assert.equal(requests.at(-1).state, "active");

      pass("Populated register and project scope");

      await visible(partRow.getByText("ASM-001", {
        exact: true,
      }));

      pass("Loaded parent assembly resolution");

      const beforeSearch = requests.length;

      await search.fill("left side");

      await visible(partRow);
      await hidden(assemblyRow);

      assert.equal(requests.length, beforeSearch);

      pass("Search restricted to loaded records");

      await search.fill("nonexistent");

      await visible(dialog.getByText(
        "No loaded components match your search.",
      ));

      pass("Search empty state");

      await search.fill("");

      await filter.selectOption("archived");

      await visible(dialog.getByText(
        "Archived Panel",
        { exact: true },
      ));

      await hidden(assemblyRow);
      await ready();

      assert.equal(requests.at(-1).state, "archived");

      pass("Archived lifecycle filter");

      await filter.selectOption("all");

      await visible(assemblyRow);
      await visible(dialog.getByText("Archived Panel"));
      await ready();

      assert.equal(requests.at(-1).state, "all");

      pass("All lifecycle filter");

      await filter.selectOption("active");

      await visible(assemblyRow);
      await hidden(dialog.getByText("Archived Panel"));
      await ready();

      assert.equal(requests.at(-1).state, "active");

      pass("Active lifecycle filter");

      scenario = "empty";

      await refresh.click();

      await visible(dialog.getByText(
        "No components match the selected lifecycle status.",
      ));

      await ready();

      pass("Empty register");

      scenario = "pagination";

      await refresh.click();
      await visible(more);
      await ready();

      await more.click();

      await visible(dialog.getByText("Joinery Detail"));
      await ready();

      assert.equal(
        requests.at(-1).afterNumber,
        "PRT-001",
      );

      assert.equal(await partRow.count(), 1);

      await hidden(more);

      pass("Pagination and duplicate identity protection");

      await visible(dialog.getByText("Not loaded", {
        exact: true,
      }));

      pass("Unloaded parent identification");

      scenario = "readonly";

      await refresh.click();

      await visible(dialog.getByText(
        "Read-only: permissions or project state restrict editing.",
      ));

      await ready();

      pass("Read-only authorization display");

      // Exercise authorization errors during pagination,
      // while protected records are already visible.

      for (const status of [401, 403, 404, 503]) {
        scenario = "pagination";

        await refresh.click();
        await visible(assemblyRow);
        await visible(more);
        await ready();

        scenario = "http-" + status;

        await more.click();

        await visible(dialog.getByRole("alert"));
        await hidden(assemblyRow);
        await hidden(partRow);
        await ready();

        if (status === 503) {
          await visible(dialog.getByText(
            "The Component Register is not enabled on this database yet.",
          ));
        }

        pass("HTTP " + status + " protected record clearing");
      }

      scenario = "http-500";

      await refresh.click();
      await visible(dialog.getByRole("alert"));
      await ready();

      pass("HTTP 500 error state");

      scenario = "populated";

      await refresh.click();
      await visible(assemblyRow);
      await ready();

      pass("Manual refresh and error recovery");

      delay = 600;

      await refresh.click();

      await visible(dialog.getByText(
        "Loading component register...",
        { exact: true },
      ));

      await close.click();
      await hidden(dialog);

      // Allow the obsolete simulated response to complete.
      await page.waitForTimeout(800);

      delay = 0;
      scenario = "empty";

      await open();

      await visible(dialog.getByText(
        "No components match the selected lifecycle status.",
      ));

      await hidden(assemblyRow);
      await ready();

      pass("Dialog closure and obsolete response protection");

      scenario = "populated";
      delay = 600;

      await refresh.click();

      await page.evaluate(
        ({ id }) => window.mountRegister(id, "Other Project"),
        { id: otherProjectId },
      );

      await hidden(dialog);

      await page.waitForTimeout(800);

      delay = 0;
      scenario = "empty";

      await open();

      await visible(dialog.getByText("Other Project"));
      await visible(dialog.getByText(
        "No components match the selected lifecycle status.",
      ));

      await hidden(assemblyRow);
      await ready();

      assert.equal(
        requests.at(-1).projectId,
        otherProjectId,
      );

      pass("Project scope change and stale record isolation");

      await close.click();

      await page.setViewportSize({
        width: 390,
        height: 844,
      });

      scenario = "populated";

      await open();
      await visible(partRow);
      await ready();

      const bounds = await dialog.boundingBox();

      assert.ok(bounds);
      assert.ok(bounds.width <= 390);
      assert.ok(bounds.x >= 0);

      await visible(close);
      await close.click();

      await hidden(dialog);

      pass("Mobile dialog accessibility");

      assert.equal(mutationRequests, 0);
      assert.equal(unexpectedRequests, 0);
      assert.deepEqual(pageErrors, []);

      pass("No mutation requests or browser exceptions");

      console.log("\n===== BROWSER REGRESSION SUMMARY =====");
      console.log("Tests passed: " + passed);
      console.log("Intercepted component requests: " + requests.length);
      console.log("Mutation requests: " + mutationRequests);
      console.log("Unexpected requests: " + unexpectedRequests);
      console.log("Browser exceptions: " + pageErrors.length);
      console.log("Database connections: 0");
      console.log("PASS: Component Register browser regression");

    } finally {
      fs.rmSync(temp, { recursive: true, force: true });
    }

    await context.close();

  } finally {
    await browser.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
