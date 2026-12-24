import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import {
  hasConfiguredRequestOrigin,
  hasLocalRequestOrigin,
} from "../src/lib/localRequestOrigin";

function request(url: string, origin: string | null): NextRequest {
  const headers = origin === null ? undefined : { origin };
  return new NextRequest(url, { headers });
}

function withEnvironment(
  appUrl: string | undefined,
  nodeEnv: string,
  run: () => void
) {
  const previousAppUrl = process.env.APP_URL;
  const previousNodeEnv = process.env.NODE_ENV;
  if (appUrl === undefined) delete process.env.APP_URL;
  else process.env.APP_URL = appUrl;
  Reflect.set(process.env, "NODE_ENV", nodeEnv);

  try {
    run();
  } finally {
    if (previousAppUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = previousAppUrl;
    if (previousNodeEnv === undefined) Reflect.deleteProperty(process.env, "NODE_ENV");
    else Reflect.set(process.env, "NODE_ENV", previousNodeEnv);
  }
}

test("inventory registration accepts the configured HTTPS origin behind a reverse proxy", () => {
  withEnvironment("https://fibonatree.taild5b02e.ts.net", "production", () => {
    const req = request(
      "http://127.0.0.1:3001/api/inventory/registration",
      "https://fibonatree.taild5b02e.ts.net"
    );
    assert.equal(hasLocalRequestOrigin(req, req.headers.get("origin")), true);
  });
});

test("mutating APIs accept valid same-origin requests", () => {
  withEnvironment("https://opossum.example.com", "production", () => {
    const req = request(
      "https://opossum.example.com/api/suppliers",
      "https://opossum.example.com"
    );
    assert.equal(hasLocalRequestOrigin(req, req.headers.get("origin")), true);
  });
});

test("development accepts localhost and loopback alternates", () => {
  withEnvironment("http://localhost:3001", "development", () => {
    const localhostRequest = request(
      "http://localhost:3001/api/projects/checklist",
      "http://127.0.0.1:3001"
    );
    const loopbackRequest = request(
      "http://127.0.0.1:3001/api/projects/checklist",
      "http://localhost:3001"
    );

    assert.equal(
      hasLocalRequestOrigin(localhostRequest, localhostRequest.headers.get("origin")),
      true
    );
    assert.equal(
      hasLocalRequestOrigin(loopbackRequest, loopbackRequest.headers.get("origin")),
      true
    );
  });
});

test("external origins and malformed origins are rejected", () => {
  withEnvironment("https://opossum.example.com", "production", () => {
    const externalRequest = request(
      "https://opossum.example.com/api/inventory/registration",
      "https://attacker.example.com"
    );
    const malformedRequest = request(
      "https://opossum.example.com/api/inventory/registration",
      "not-an-origin"
    );
    const pathRequest = request(
      "https://opossum.example.com/api/inventory/registration",
      "https://opossum.example.com/path"
    );

    assert.equal(
      hasLocalRequestOrigin(externalRequest, externalRequest.headers.get("origin")),
      false
    );
    assert.equal(
      hasLocalRequestOrigin(malformedRequest, malformedRequest.headers.get("origin")),
      false
    );
    assert.equal(
      hasLocalRequestOrigin(pathRequest, pathRequest.headers.get("origin")),
      false
    );
  });
});

test("missing origins are rejected", () => {
  withEnvironment("https://opossum.example.com", "production", () => {
    const req = request("https://opossum.example.com/api/inventory/registration", null);
    assert.equal(hasLocalRequestOrigin(req, req.headers.get("origin")), false);
  });
});

test("production rejects development-only loopback alternatives", () => {
  withEnvironment("https://opossum.example.com", "production", () => {
    const req = request(
      "http://127.0.0.1:3001/api/inventory/registration",
      "http://localhost:3001"
    );
    assert.equal(hasLocalRequestOrigin(req, req.headers.get("origin")), false);
  });
});

test("authentication-specific validation accepts only the configured origin", () => {
  withEnvironment("https://opossum.example.com", "development", () => {
    assert.equal(hasConfiguredRequestOrigin("https://opossum.example.com"), true);
    assert.equal(hasConfiguredRequestOrigin("http://localhost:3001"), false);
    assert.equal(hasConfiguredRequestOrigin(null), false);
  });
});

test("malformed APP_URL configuration fails closed", () => {
  withEnvironment("not a URL", "development", () => {
    assert.equal(hasConfiguredRequestOrigin("not a URL"), false);
    assert.equal(hasConfiguredRequestOrigin("https://opossum.example.com"), false);
  });
});
