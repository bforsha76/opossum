# OPSM-AIO.1 — Core orchestration contracts

Scope: new, inert provider-independent TypeScript data contracts, pure validators, state-transition rules and synthetic regression tests. Architectural basis: AIO.0A.3. No existing imports, API routes, module integrations, dependencies, migrations, credentials, network calls or database queries are added.

- core.ts: versioned request/run/context contracts; principal, provider/model, routing, tool, proposal/approval, usage and audit shapes.
- validation.ts: strict runtime parsing for requests, principal shape, scoped context, provider/model descriptors, token usage, bounded JSON, action proposal and approval metadata; run transition rules.
- core-contracts.test.ts: deterministic synthetic fixtures; positive and negative regression cases.

The caller must derive and authorize workspace and principal on the server. A matching workspace value, role, fingerprint or approval metadata is NOT authorization. Fingerprint computation, verification against persisted proposals, revalidation at execution, registry eligibility, actual model request/result validators, durable usage and audit persistence, and all real operations are deferred to subsequent stages. The parsed draft mode is a representation only, not a feature activation. Prices/costs use integer currency microunits; calculation and settlement remain deferred. Completeness refers to an explicit retrieval scope, not entire-workspace knowledge.

Execute targeted TypeScript compilation and tsx tests using the existing local dependencies. Full-project checks may report unrelated workstream failures; do not fix or stage unrelated changes under AIO.1. No server or database is needed. No API keys are needed.
