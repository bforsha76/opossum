# OPSM-FIN.3 — Operational read-only Finance closeout
Baseline: review/allocation-start, 2e6a7c6655add9f905c26089620f8414399ab02b.
Finance foundation migration 095 remains installed and inactive; no posting activation or database changes in FIN.3.

## Qualified scope
- Active-lifecycle recorded project value, not recognized revenue.
- Remaining ordered purchase commitments at captured PO line prices; exact per-line USD cent rounding, not accounts payable.
- Complete, partial and unavailable source coverage; no demo data or invented monetary values. No authoritative cash, budgets, profitability, actual material/labor costs, AR/AP, statements or posting yet.
- Owner/admin, authenticated session-bound workspace, same-snapshot read-only authorization and financial queries, then a fresh authorization recheck. No lock-taking reads or client-supplied role. Private no-store responses; non-GET blocked. Fresh check reduces revocation exposure but cannot eliminate the race after final check.
- Live dashboard preserves OPSM blue and emerald Finance identity. Client validates responses, rechecks workspace, rejects stale request generations, clears on selection/focus/visibility events. Cross-tab signals are asynchronous and can be unavailable. No cache or demo fallback. Existing workspace action semantics preserved.
- FIN.3D local success reported, independently gated by FIN.3E receipt; disposable PG16/Next harness with synthetic sessions, not complete actual login workflow. FIN.3E receipt validates 227 offline tests, actual-import typecheck, exact 11 installed paths. Owner reported dashboard looks good.
- FIN.3F checkpoint requires 227 current read regressions, 144 foundation regressions, 25 application regressions, isolated production build, Finance page/API compiled route verification, reviewed standalone packaging, exact staging and verified remote synchronization. It is not a claim of a full production authenticated browser suite or posting authorization.

## Reproducible regression
From repository root, run `node tests/finance-read/run-regression.cjs`. Uses installed TypeScript, compiles external temporary output, tests no database. Optional PGlite fixture sources are preserved without introducing a dependency; they were development evidence, not substitutes for PG16 qualification. Finance foundation test candidates remain unchanged. Full production verification is a separate controlled checkpoint record.

## Future work
Financial posting remains BLOCKED. Project cost drilldown, received material/labor basis, awarded estimate baseline, inventory valuation activation and accounting integration require separate authorization and qualification. No unrelated AI Orchestrator work included in this checkpoint.
