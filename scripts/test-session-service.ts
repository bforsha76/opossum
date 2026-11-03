import assert from "node:assert/strict";
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());

async function runTests() {
  const {
    createSession,
    validateSession,
    revokeSession,
  } = await import("../src/lib/auth/sessionService");

  const userId = "2257ee27-02cb-4c45-8b1c-bee66691f197";

  let token: string | undefined;

  console.log("\nOPOSSUM DATABASE SESSION TEST\n");

  try {
    const created = await createSession(userId);
    token = created.token;

    assert.ok(token);
    assert.ok(created.sessionId);
    assert.ok(created.expiresAt instanceof Date);
    console.log("PASS: Session created in PostgreSQL.");

    const authenticated = await validateSession(token);

    assert.ok(authenticated);
    assert.equal(authenticated.userId, userId);
    assert.equal(authenticated.user.status, "active");
    console.log("PASS: Valid session authenticates its user.");

    const revoked = await revokeSession(token);

    assert.equal(revoked, true);
    console.log("PASS: Session successfully revoked.");

    const afterRevocation = await validateSession(token);

    assert.equal(afterRevocation, null);
    console.log("PASS: Revoked session cannot authenticate.");

    const revokedAgain = await revokeSession(token);

    assert.equal(revokedAgain, false);
    console.log("PASS: Previously revoked session cannot be revoked again.");

    console.log("\nALL DATABASE SESSION TESTS PASSED\n");
  } finally {
    if (token) {
      await revokeSession(token).catch(() => {});
    }

    const { db } = await import("../src/lib/db");
    await db.end();
  }
}

runTests().catch((error) => {
  console.error("\nSESSION TEST FAILED:", error.message);
  process.exitCode = 1;
});