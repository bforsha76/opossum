# OPSM-AIO.7 - Policy, authorization and approval engine

Date: 2026-12-28 | Baseline: AUDIT.2E checkpoint 21dba00b553434ebd5746fef0dfb3c3087f4a265 plus the five verified AIO.6 files. Synthetic implementation only; the local verification transcript is the acceptance evidence.

## Policy boundary

The new server-only policy engine is deny-by-default under the fixed synthetic policy version `synthetic-aio7-v1`. It evaluates eligibility for synthetic review, not permission for live execution. The AIO.6 read executor and its separate grant remain unchanged. No public route, session bridge, model gateway, database, job, business operation or production activation is added.

Trusted server evidence is separate from untrusted call data. Context carries the independently established user principal, current selected workspace and session identity, active workspace/membership/session flags, explicit workspace authority ceiling, policy version and freshness window. It must be synthetic-only, exact workspace, owner/admin, and at most authority 2. Role never grants domain access. Observer/advisor/draft require authority 0/1/2 respectively. Service, operator and autonomous identities/authority remain disabled. Both context and independent domain evidence must have canonical UTC times, be current and have a maximum 60-second validity interval.

For AIO.6 read calls, the existing exact catalog decoder is reused; the policy digest binds the canonical workspace, call ID, descriptor/tool/schema/policy key, policy version, sorted explicit record IDs, limit and normalized search terms. Domain evidence must bind exactly to this digest, current actor/session/role/workspace, policy version, purpose and workspace-private classification; missing, malformed, denied, stale or altered evidence fails closed. It is not a cryptographic signature or a live authorization resolver. The trusted server must obtain evidence independently; no browser/model can supply authoritative context or evidence. The data handling policy separately receives trusted classification and requested mode/destination, denies restricted, secret and unknown classifications and **all** external destinations, even public data. Local eligibility alone does not grant record access.

## Approval state machine

A single hypothetical operation, `synthetic.preview_record_label`, exists only for exercising approval semantics; it is not in the AIO.6 executable catalog and has no adapter or mutation implementation. Draft input is a single target record ID, expected version and normalized bounded label. The server controls workspace, run linkage, generated proposal ID, tool identity, policy and expiry. The draft grant binds the exact normalized arguments and target, not a general permission.

A SHA-256 digest over a domain-separated ordered JSON tuple binds the proposal identity/version, run, workspace, user and role, tool and schema identity/policy key, normalized arguments, exact target/version, policy, created/expiry timestamps and fixed impact summary/risk. Canonical IDs and NFC label are used; validation recomputes the digest rather than trusting the supplied fingerprint. Fingerprint integrity is not proof of permission.

The per-workspace synthetic in-memory ledger is private to a server instance, bounded at 100 entries, with no persistence or cleanup/reuse in this milestone:

- Pending proposal: 15-minute lifetime, fixed.
- Approved or denied: only one decision, by a separate current owner/admin with exact independently authorized decision evidence; no self-approval even through a second session.
- Approval: at most five minutes, capped by proposal expiry. Revalidation requires the exact stored proposal, approval, original proposer and approver roles/sessions, current independent domain evidence for both, and matching active target/version. All evidence must be current. The server's clock must not move backward.
- Revoked: original approving actor with current session/role and independently authorized revocation. Terminal; not replaceable.
- Expired: at the exact expiry boundary; terminal. Denied is terminal.
- Invalidated: current authorized target evidence for the correct workspace and record confirms a changed version or inactive target. Terminal; restoring an older revision does not revive it. Other invalid context or authorization attempts simply deny and create no new decision.

The returned approval view contains only correlation and decision metadata, not arguments, source content, actor session IDs or raw diagnostics. Every policy or approval result has `executionAllowed: false`. Even approved/revalidated proposals cannot execute, effect a write, issue a tool grant, emit a durable receipt, dispatch a provider or authorize egress. Decisions do not imply physical rollback, durable revocation, cross-process consistency, idempotent effects, concurrency locks or exactly-once behavior.

## Verification

Adds exactly four files: `policy/engine.ts`, `approvals/engine.ts`, `tests/ai/orchestration/policy-approval.test.ts`, and this document. The installer verifies the 207 checkpoint pins plus five AIO.6 file hashes (212 unique pins), exact prior untracked AIO.6 inventory, all 84 migration files, preserved branch/index/tracked source, patched dependency versions, strict targeted TypeScript, server-only marker and 29 new synthetic unit groups with 131 prior regressions. Tests cover exact binding, current context, roles and authority, denied egress, hostile inputs, tampered proposals, stale target/actor/session, one-decision semantics, self-approval, expiry, revocation, invalidation, clock regression and ledger isolation/bounds. No real DB/network, provider, Git write or build is needed.

Authoring verification: TypeScript 5.9.3 and all 29 new tests passed against the prior orchestration source fixture with the equivalent Next.js bundled server-only marker. The actual repository installer checks its installed marker and reruns all prior 131 orchestration tests.

## Production gates

Synthetic decisions must not be treated as production authorization. AIO.8 and later phases must design the real server-only session and selected-workspace bridge, authoritative module policy/domain resolver, role and grant design, versioned policy storage, durable proposals/approvals/revocation and immutable receipts under reviewed retention, transaction-bound current authorization and locked version checks, durable idempotency/fencing and reconciliation, isolated PostgreSQL permission/concurrency and browser/HTTP integration. Policy evidence is trusted in-process fixture input, not a security token. No service delegation or operator/autonomous mode is approved. Financial commitments, purchasing, deletion, record releases, external messages and sensitive sharing remain unavailable. No migration 087 or primary deployment is authorized.
