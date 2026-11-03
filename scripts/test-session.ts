import assert from "node:assert/strict";
import {
  generateSessionToken,
  hashSessionToken,
  getSessionExpiration,
  SESSION_DURATION_DAYS,
} from "../src/lib/auth/session";

function runTests() {
  console.log("\nOPOSSUM SESSION SECURITY TEST\n");

  const token = generateSessionToken();

  assert.equal(typeof token, "string");
  assert.equal(token.length, 43);
  console.log("PASS: Secure session token generated.");

  const secondToken = generateSessionToken();

  assert.notEqual(token, secondToken);
  console.log("PASS: Session tokens are unique.");

  const tokenHash = hashSessionToken(token);

  assert.notEqual(tokenHash, token);
  assert.equal(tokenHash.length, 64);
  console.log("PASS: Session token is securely hashed.");

  assert.equal(
    hashSessionToken(token),
    hashSessionToken(token)
  );
  console.log("PASS: Token hashing is consistent.");

  assert.notEqual(
    hashSessionToken(token),
    hashSessionToken(secondToken)
  );
  console.log("PASS: Different tokens produce different hashes.");

  const expiration = getSessionExpiration();
  const expectedExpiration = new Date();

  expectedExpiration.setDate(
    expectedExpiration.getDate() + SESSION_DURATION_DAYS
  );

  const difference = Math.abs(
    expiration.getTime() - expectedExpiration.getTime()
  );

  assert.ok(difference < 2000);
  console.log("PASS: Session expiration is set to 30 days.");

  console.log("\nALL SESSION TESTS PASSED\n");
}

runTests();