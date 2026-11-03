import assert from "node:assert/strict";
import {
  hashPassword,
  verifyPassword,
} from "../src/lib/auth/password";

async function runTests() {
  console.log("\nOPOSSUM PASSWORD SECURITY TEST\n");

  const password = "OpossumSecureTest2026!";

  const passwordHash = await hashPassword(password);

  assert.notEqual(passwordHash, password);
  console.log("PASS: Password is stored as a hash.");

  assert.ok(passwordHash.startsWith("$argon2id$"));
  console.log("PASS: Argon2id hashing is being used.");

  assert.equal(
    await verifyPassword(password, passwordHash),
    true
  );
  console.log("PASS: Correct password is verified.");

  assert.equal(
    await verifyPassword("WrongPassword2026!", passwordHash),
    false
  );
  console.log("PASS: Incorrect password is rejected.");

  await assert.rejects(
    hashPassword("short"),
    /at least 12 characters/
  );
  console.log("PASS: Short passwords are rejected.");

  console.log("\nALL PASSWORD TESTS PASSED\n");
}

runTests().catch((error) => {
  console.error("Password tests failed:", error.message);
  process.exitCode = 1;
});