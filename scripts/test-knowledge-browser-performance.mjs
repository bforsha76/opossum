import assert from "node:assert/strict";
import { chromium } from "playwright";

const baseURL = "http://127.0.0.1:3001";

const workspaceId =
  "a0500000-0000-4000-8000-000100000001";

const results = [];

let authenticationFailures = 0;
let instrumentationErrors = 0;
let unexpectedErrors = 0;

for (const channel of ["chrome", "msedge"]) {

  let browser;

  console.log(`\n===== BROWSER: ${channel} =====`);

  try {

    browser = await chromium.launch({
      channel,
      headless: true,
      timeout: 30000,
    });

    console.log(`Browser version: ${browser.version()}`);

    for (const scenario of [
      "direct-login",
      "direct-knowledge",
      "login-to-knowledge",
    ]) {

      const context = await browser.newContext({
        baseURL,
        serviceWorkers: "block",
      });

      const errors = [];

      console.log(`\n--- Scenario: ${scenario} ---`);

      try {

        assert.equal(
          (await context.cookies()).length,
          0
        );

        const page = await context.newPage();

        page.on("pageerror", (error) => {

          errors.push({
            message: error.message,
            stack: error.stack ?? "",
          });

          console.log(`PAGE ERROR: ${error.message}`);

          console.log(error.stack ?? "");

        });

        if (
          scenario === "direct-login" ||
          scenario === "login-to-knowledge"
        ) {

          const response = await page.goto("/login", {
            waitUntil: "load",
            timeout: 60000,
          });

          assert.ok(response);

          assert.equal(response.status(), 200);

        }

        if (scenario !== "direct-login") {

          await page.goto("/knowledge", {
            waitUntil: "domcontentloaded",
            timeout: 60000,
          });

        }

        await page.waitForURL(
          (url) =>
            url.origin === baseURL &&
            url.pathname === "/login",
          {
            waitUntil: "load",
            timeout: 30000,
          }
        );

        await page.getByRole("button", {
          name: "Sign In",
          exact: true,
        }).waitFor({
          state: "visible",
          timeout: 15000,
        });

        // Diagnostic observation period only.
        await page.waitForTimeout(2000);

        assert.equal(
          new URL(page.url()).pathname,
          "/login"
        );

        const apiResponse = await context.request.get(
          `/api/knowledge?workspaceId=${workspaceId}`,
          {
            maxRedirects: 0,
            timeout: 30000,
          }
        );

        assert.equal(apiResponse.status(), 401);

        console.log("PASS: Login page visible.");
        console.log("PASS: Protected API remains unauthorized.");

        for (const error of errors) {

          if (
            error.message.includes("Performance") &&
            error.message.includes("negative time stamp")
          ) {

            instrumentationErrors++;

          } else {

            unexpectedErrors++;

          }

        }

        results.push({
          browser: channel,
          scenario,
          authentication: "PASS",
          runtimeErrors: errors.length,
        });

      } catch (error) {

        authenticationFailures++;

        console.error(`SCENARIO FAILED: ${error.message}`);

        results.push({
          browser: channel,
          scenario,
          authentication: "REVIEW",
          runtimeErrors: errors.length,
        });

      } finally {

        await context.close();

      }

    }

  } catch (error) {

    unexpectedErrors++;

    console.error(`BROWSER FAILURE: ${error.message}`);

  } finally {

    if (browser) {
      await browser.close();
    }

  }

}

console.log("\n===== SCENARIO RESULTS =====");

console.table(results);

console.log(
  `Scenario failures: ${authenticationFailures}`
);

console.log(
  `Performance instrumentation errors: ${instrumentationErrors}`
);

console.log(
  `Unexpected runtime errors: ${unexpectedErrors}`
);

console.log(
  `Completed scenarios: ${results.length} / 6`
);

if (
  authenticationFailures > 0 ||
  instrumentationErrors > 0 ||
  unexpectedErrors > 0 ||
  results.length !== 6
) {

  console.log(
    "REVIEW REQUIRED: Browser diagnostics are not completely clean."
  );

  process.exitCode = 1;

} else {

  console.log("PASS: All six browser scenarios completed without errors.");

}