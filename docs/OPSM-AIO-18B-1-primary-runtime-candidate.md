# AIO.18B.1 — Primary priority runtime candidate (source only)

Accepted source baseline: `review/allocation-start`, commit
`135d97334c0c810ab3431fa6047163768f2dc281`.
Candidate 093 SHA-256: `7a242784c188a45d5e1073079da1be8bf14f3e8451e56cd5dcb37098589562c4`.

Candidate 094 stays in database/migration-candidates. It derives from 093
without changing its proposal, approval, bounded aggregate evidence, single
dispatch permission, metering, recovery or immutable state machine.
It has fixed primary role names and a separately rendered database OID guard.
The unrendered SQL is intentionally rejected. A future authorized installer
must independently verify the OID and bind the installation to the exact
local PostgreSQL 16 target. It must create all three fresh restricted NOLOGIN
roles with no passwords in the same transaction before applying the candidate.
Installation creates no lane, proposal, charge, login or provider call.
It adds a conservative effective-privilege check for runtime roles; unexpected
existing PUBLIC grants are a stop condition, not permission to revoke them.
The application and worker wrapper grants are disjoint.
The executor has only the inherited reviewed column grants, including UPDATE
privileges needed for row locks in actor/accounting helpers; those are not
a claim that the executor cannot modify rows. It cannot log in or be assumed
by runtime login roles. No exposed wrapper is intended to mutate business data.

## Required future gates (not completed here)

- Independently compare migration history, actual schema and effective grants,
  absence of conflicting roles/schemas/policies, closed 091 receipt, accounting
  and HBA fingerprint against accepted evidence. The candidate's baseline guard
  checks the history tail and closed lane/probe, not the full receipt fingerprint.
- Rehearse transaction, rollback, restoration and catalog checks on an isolated
  PostgreSQL 16 instance configured to simulate the primary name and OID; never
  redirect the primary-only template to an ordinary database. No primary write
  until rehearsal is accepted. Test default ACLs, security-definer functions,
  effective grants including sequences and non-wrapper callable functions,
  direct table/column denials, public schema privileges, no cross-DB login,
  and actual restricted role identities. Do not grant broader access to make
  tests pass. HBA changes require their own reviewed backup/rollback plan.
- Verify existing owner and membership authority, independent owner approval,
  one explicitly selected workspace, fresh evidence, 100/100 limits, one
  proposal and one dispatch, local model pin, no fallback/retry and accounting.
- Preserve 091 history and accounting byte-for-byte where applicable;
  use a separately reviewed zero-rate period/account provisioning plan.
- Build separate default-disabled primary application target and worker in
  AIO.18B.2. Existing isolated targets and worker remain unchanged.
- Require explicit authorization for installation and, separately, activation.
  Plan lane expiry and closure, NOLOGIN, credential isolation, connection
  termination and uncertain dispatch reconciliation.
- No raw SQL invocation or ordinary migration runner is authorized.

## Validation scope

Archive fingerprints (7 SQL, 36 runtime source files) verified locally against
their manifests. Source-level transformation and structural checks performed;
no PostgreSQL server or PowerShell runtime was available in the authoring
environment. SQL compilation, execution, privilege verification against a
real database, and PowerShell execution remain pending. This is a draft for
controlled source installation, not a deployment approval.
