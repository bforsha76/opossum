# OPSM-AIO.4 — Workspace context and knowledge retrieval

## Scope

Staged server-side read service; no existing route/UI changes, no migrations, no persistence, no provider calls and no automatic model dispatch. AIO.1–3 remain unchanged. SQL was designed from the supplied source/database compatibility audits. The installer runs a real local PostgreSQL read-only query preflight without returning customer records.

- context/contracts.ts: bounded request, server-derived identity, explicitly authorized record scope, evidence/provenance and completeness.
- context/postgres.ts: parameterized read-only SQL, active session/membership checks and connection cleanup.
- context/retrieval.ts: scoped knowledge term search, authorized project headers and curated industry reference aggregation.
- context/server.ts: server-only staged integration with existing session cookie validation, selected-workspace resolver and Industry Foundation search. No production caller has been wired.
- scripts/ai/aio4-read-only-postgres-preflight.ts: verifies local database target and actual SQL syntax/schema by executing queries with nil identity and empty authorized ID arrays.
- tests: synthetic query/authorization/row/provenance regression, targeted server bridge typecheck.

## Authorization

The server derives session/user identity from existing authentication and selected workspace, not from client input. The context transaction verifies active user, workspace, workspace membership and unrevoked/unexpired session. Read-only transaction rules prohibit the existing write authorization's FOR SHARE query, so AIO.4 performs a separate scoped read check and revalidates selected workspace, session, membership and role before releasing a result. READ COMMITTED enables fresh rechecks; the multiple source reads are not one repeatable snapshot.

Private retrieval initially requires owner/admin AND a trusted domain authorization scope resolver that supplies only explicitly authorized, appropriate, non-restricted record IDs for local AI context. The resolver must enforce existing project/knowledge-specific permissions, not simply trust a browser-selected ID list. No default full-workspace scope exists. Empty scope reads nothing. Active lower roles can use curated industry references only. This is deliberately more conservative than existing interactive module permissions; fine-grained role expansion requires review. The supplied audits do not establish every module-level permission rule, so the domain scope resolver is a required integration dependency, not an implemented permissive fallback. The server bridge is not exposed via any HTTP route or tool. Existing session validation may maintain session metadata; the context SQL itself is enclosed in its own enforced read-only transaction.

Every private SQL read is bound to workspace ID, explicitly authorized IDs and active lifecycle through workspace-qualified joins. The returned rows are also checked against the authorized scope and workspace; wrong or duplicate identity fails the entire retrieval, not a partial silently filtered answer. Scope is re-resolved and must be unchanged before result release. Revalidation does not eliminate all races; future dispatch must authenticate, classify and authorize again, and no actual customer-data egress is enabled here.

## Retrieval and completeness

Initial sources: active knowledge records (weighted case-insensitive ASCII keyword substrings across title, category, tags, description), explicitly authorized active project headers (no task, people, cost or financial details), and the existing shared Industry Foundation search. Curated guidance retains reference attribution, source kind, URL and review qualification. Reference URLs are metadata; never fetched. No raw closeout snapshots, restricted records, embeddings, external document ingestion or arbitrary SQL. Project results are not keyword-filtered: they represent the authorized project scope. Existing lookup selection and domain authorization remain owner responsibilities.

Maximum 500 query characters and 12 unique ASCII terms, 20 returned items per source, 250 explicitly authorized IDs per private source. Nonblank terms which normalize to no meaningful tokens are rejected instead of broadening search. Each query requests limit+1, allowing actual more-results indication. Each clipped record and results omitted by the aggregate 24,000 byte evidence budget are explicitly marked; evidence byte budget covers serialized evidence items, not the whole envelope. Completeness is only relative to selected sources, explicit scope and query, not a complete business inventory. Empty authorization scope and empty query result are not evidence of zero workspace records.

Items preserve workspace/shared scope, source identity, retrieval timestamp, and for private rows the observed updated_at timestamp (not an immutable revision ID). Active records may still be unreviewed: no published status was confirmed. Every item including industry guidance is labeled untrusted_evidence; instructions in descriptions, vendor data or references are never promoted to instruction authority. The evidence sensitivity flag describes the returned evidence, not the user's query, scope counts, other envelope metadata or permission to disclose it. Never forward the entire result or identifiers without separate egress minimization and authorization. This package never constructs an executable prompt or invokes a model. Never infer restricted-data classification solely from a workspace flag.

## Verification and outstanding gates

Combined AIO.1–4 synthetic regression, an existing Industry Foundation retrieval test, and targeted typecheck, including existing OpenAI SDK binding and server bridge through project path aliases. The installer also verifies actual PostgreSQL syntax/schema in opossum_dev using a read-only transaction, no customer records returned, and preserves previous source hashes plus Git status/diff/untracked content.

The read-only preflight verifies query compatibility, not real cross-tenant rows, complete domain ACL behavior, publication status or runtime cookie/route integration. Before exposing private retrieval in production, map and verify the actual domain scope resolver, exercise authenticated multi-workspace isolation on an isolated test DB, review restricted data classification, and integrate secure prompt/payload provenance and egress controls. No new full-text/vector dependency or database object is required for this milestone.
