# OPSM-AIO.6 - Tool catalog and read-only module adapters

Date: 2026-12-28 | Baseline: AUDIT.2E commit `21dba00b553434ebd5746fef0dfb3c3087f4a265`, branch `review/allocation-start`. This document defines the synthetic implementation and acceptance criteria. The local installation transcript is authoritative for verification.

## Catalog and contracts

The initial catalog is closed, immutable, versioned and read-only. Discovery is metadata, not permission. It exposes neither a provider-facing tool specification nor a route. Version 1.0.0, input schema 1, and a distinct policy key are bound to each operation.

| Tool | Input | Output |
| --- | --- | --- |
| projects.read_headers | Explicit nonempty record IDs and limit | Active project header, reference, status, priority, target completion date |
| knowledge.read_records | Explicit nonempty record IDs and limit | Active knowledge title, category, description, tags |
| knowledge.search_records | Explicit nonempty record IDs, limit, bounded query | Same knowledge fields; deterministic search within the granted set |

Maximum 100 IDs, 20 visible rows, 500 query characters and 12 normalized terms. No caller-selected columns, database identifiers, SQL, wildcard scope, mutation, network, shell, filesystem, external disclosure or implicit tool selection. Estimates, Inventory, Engineering, Suppliers, People, Market, Maker, Finance, dashboard, activity, integrations and industry reference tools are deliberately deferred pending their own scoped policies. No real application endpoints or model gateway changes.

## Execution and authorization

A strict input decoder accepts only the call identity, versioned tool identity and that tool's input fields. Trusted server code supplies the pool, authenticated identity, selected workspace, synthetic policy version and independent domain authorization callback. No caller/model/browser supplies these dependencies. No default domain grant. The callback receives the exact canonical call ID, descriptor, actor/workspace/session/role, normalized record IDs, limit, search terms, classification and purpose. Its explicit grant must match all of these; broader, smaller, stale, malformed or altered scopes are denied. Read grants do not authorize external egress or other tool calls.

The server-only executor accepts only `synthetic-aio6-v1`, a disposable database named `opossum_aio6_db_<12 hex>` on loopback port 5432, audited ordinary application role, no superuser/BYPASSRLS, clean AI actor GUCs and a verified READ ONLY transaction. Synthetic workspace slug and user email markers are mandatory. Active membership/session/workspace are read via the AIO.4 authorized-context SQL; only owner/admin are eligible for this synthetic milestone, and neither role is a domain permission grant. Selection, authorization rows, fixture marker and exact domain grant are checked before and after the adapter read, and target/transaction checks surround retrieval. Existing AIO.4 read-only helper rolls back and discards suspect connections; failures return no evidence. The callbacks are trusted server code, not an arbitrary SQL sandbox; they must not modify transaction state or data. READ COMMITTED and final checks are not proof against all races, nor a replacement for actual production domain authorization.

Adapters reuse the pinned AIO.4 parameterized project/knowledge SQL (workspace and explicit record IDs, active lifecycle, bounded results, deterministic order). All rows including lookahead are validated for shape, scope, duplicate identity, types, dates, revision, length and field allowlist. Returned evidence is separately labelled workspace-private and untrusted; no prompt injection becomes an instruction. The record JSON budget is 24,000 UTF-8 bytes. Lookahead, truncation, budget omissions and unmatched/filtered IDs are explicit. An empty search is complete only for the requested search and authorized set, not proof of workspace-wide absence.

The executor emits a sanitized in-memory receipt (correlation, tool/schema/policy identity, workspace, timestamps, outcome, reason, count). It contains no raw query, returned text, actor/session tokens or provider payload. No persistence, audit database insertion, idempotency claim for repeated reads, billing, automatic retry or release of results to a model.

## Verification and gate

New files: `tools/catalog.ts`, `tools/adapters.ts`, `tools/executor.ts`, `tests/ai/orchestration/tool-catalog-adapters.test.ts`, and this document. The implementation uses existing TypeScript, tsx, Node test and server-only packages, without dependency or schema changes.

The installer verifies the synchronized Git checkpoint, all 128 checkpoint file hashes and 121 source pins (207 unique raw-byte pins), migration inventory, patched dependency versions and clean tracked/index state. It creates only the five exact-byte new files, runs strict targeted TypeScript verification, 22 new synthetic test groups, and all prior AIO.1-5d unit tests (109). New tests exercise hostile input, malformed grants, target/policy/identity gates, record scope, final access changes, row validation, bounded evidence, sanitized failures, rollback and release failure. Tests use explicitly simulated database clients; no real database or network is accessed, and actual domain ACL, live role/fixture execution and PostgreSQL concurrency are not claimed. The AIO.4 query SQL and AIO.5 persistence SQL were exercised in prior distinct milestones; no new migrations or live application test is run here. This milestone is not production activation.

Authoring verification: new modules and tests compiled using TypeScript 5.9.3 against the prior orchestration source fixture, and 22 Node unit test groups passed. The local authoring fixture used the equivalent Next.js bundled server-only marker; the installer checks the actual repository dependency and runs tests with the Node react-server condition. Existing source files, migrations, configuration, database history, Git index, branch and HEAD are unchanged by the installer.

Before any live read tool is exposed: design and verify server-owned selected-workspace/session bridge, real per-module and per-record authorization/classification, least-privilege isolated runtime role, revocation and concurrency behavior, egress and retention policy, persistent sanitized receipts where approved, and actual isolated PostgreSQL permission regression. AIO.7 policy and approval design remains separate. No production tool dispatch, primary migration installation or deployment is authorized.
