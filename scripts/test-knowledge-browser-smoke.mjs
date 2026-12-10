import assert from "node:assert/strict";
import { chromium } from "playwright";

const baseURL = "http://127.0.0.1:3001";

const workspaceId =
  "a0500000-0000-4000-8000-000100000001";

let browser;
let context;

const failures = [];

async function check(label, operation) {

  try {

    await operation();

    console.log(`PASS: ${label}`);

  } catch (error) {

    failures.push(label);

    console.error(`FAIL: ${label}`);

    console.error(error.message);

  }

}

try {

  browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    timeout: 30000,
  });

  console.log("PASS: Existing Chrome launched.");

  console.log(`Chrome version: ${browser.version()}`);

  context = await browser.newContext({
    baseURL,
    serviceWorkers: "block",
  });

  assert.equal(
    (await context.cookies()).length,
    0
  );

  console.log("PASS: Isolated browser context contains no cookies.");

  // Verify API protection independently of page navigation.

  await check(
    "Unauthenticated Knowledge API returns HTTP 401",
    async () => {

      const response = await context.request.get(
        `/api/knowledge?workspaceId=${workspaceId}`,
        {
          maxRedirects: 0,
          timeout: 30000,
        }
      );

      console.log(
        `Knowledge API status: ${response.status()}`
      );

      assert.equal(response.status(), 401);

    }
  );

  await check(
    "Unauthenticated Projects API returns HTTP 401",
    async () => {

      const response = await context.request.get(
        `/api/projects?workspaceId=${workspaceId}`,
        {
          maxRedirects: 0,
          timeout: 30000,
        }
      );

      console.log(
        `Projects API status: ${response.status()}`
      );

      assert.equal(response.status(), 401);

    }
  );

  // Inspect the initial HTTP response without following redirects.

  const rawResponse = await context.request.get(
    "/knowledge",
    {
      maxRedirects: 0,
      timeout: 60000,
    }
  );

  const rawBody = await rawResponse.text();

  console.log("\n===== RAW KNOWLEDGE PAGE RESPONSE =====");

  console.log(`HTTP status: ${rawResponse.status()}`);

  console.log(
    `Location: ${rawResponse.headers()["location"] ?? "(none)"}`
  );

  console.log(
    `NEXT_REDIRECT marker: ${rawBody.includes("NEXT_REDIRECT")}`
  );

  console.log(
    `Login path referenced: ${rawBody.includes("/login")}`
  );

  console.log(
    `Response body length: ${rawBody.length}`
  );

  // Record navigation and runtime failures.

  const page = await context.newPage();

  const pageErrors = [];

  page.on("pageerror", (error) => {

    pageErrors.push(error.message);

    console.error(`PAGE ERROR: ${error.message}`);

  });

  page.on("framenavigated", (frame) => {

    if (frame === page.mainFrame()) {

      console.log(`NAVIGATION: ${frame.url()}`);

    }

  });

  await check(
    "OPOSSUM login page returns HTTP 200",
    async () => {

      const response = await page.goto("/login", {
        waitUntil: "domcontentloaded",
        timeout: 60000,
      });

      assert.ok(response);

      assert.equal(response.status(), 200);

      assert.equal(
        new URL(page.url()).origin,
        baseURL
      );

      assert.equal(
        new URL(page.url()).pathname,
        "/login"
      );

    }
  );

  await check(
    "Unauthenticated Knowledge page completes redirect to login",
    async () => {

      const response = await page.goto("/knowledge", {
        waitUntil: "domcontentloaded",
        timeout: 60000,
      });

      console.log(
        `Initial navigation status: ${response?.status()}`
      );

      console.log(
        `Immediate browser URL: ${page.url()}`
      );

      await page.waitForURL(
        (url) =>

          url.origin === baseURL &&

          url.pathname === "/login",

        {
          waitUntil: "domcontentloaded",
          timeout: 30000,
        }
      );

      console.log(`Completed browser URL: ${page.url()}`);

      assert.equal(
        new URL(page.url()).pathname,
        "/login"
      );

    }
  );

  console.log("\n===== FINAL PAGE DIAGNOSTICS =====");

  console.log(`Final browser URL: ${page.url()}`);

  console.log(`Page title: ${await page.title()}`);

  const visibleText = await page.locator("body").innerText({
    timeout: 10000,
  });

  console.log(
    `Visible page text: ${visibleText.slice(0, 2000)}`
  );

  await check(
    "No unhandled browser runtime errors",
    async () => {

      assert.equal(
        pageErrors.length,
        0,
        pageErrors.join("\n")
      );

    }
  );

  if (failures.length > 0) {

    console.error(
      `\nFAILED CHECKS: ${failures.length}`
    );

    for (const failure of failures) {

      console.error(` - ${failure}`);

    }

    process.exitCode = 1;

  } else {

    console.log("\nPASS: All browser smoke checks completed.");

  }

} catch (error) {

  console.error("FATAL:", error.message);

  process.exitCode = 1;

} finally {

  if (context) {

    await context.close();

    console.log("PASS: Browser context closed.");

  }

  if (browser) {

    await browser.close();

    console.log("PASS: Browser closed.");

  }

}