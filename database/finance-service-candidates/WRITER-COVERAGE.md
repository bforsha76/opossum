# FIN.2D.3 — service candidate and writer coverage

Candidate-only code. Do not import into the Next.js runtime, install SQL 095, activate policies, or call a production database. The reference engine is byte-for-byte FIN.2C. The adapter accepts frozen, server-derived source evidence; inputs are not HTTP contracts or authorization tokens. It returns SQL-shaped intent objects but does not insert them. Its runtime execute entrypoint always throws. No existing source route or routine has been changed.

## Source boundaries confirmed

| Source operation | Captured wiring | Offline candidate / unresolved |
|---|---|---|
| Direct stock receipt | public.post_inventory_stock; immutable movement, request registry stock_movement | Receipt origin + positive event, use movement acquisition rate or NULL. Require exhaustive link discovery. |
| Projects issue | src/app/api/projects/materials/route.ts lines 492–545; reservation update, consumed movement, issue insert, audit in withTransaction | Validate movement, issue, reservation, workspace/item/location/quantity and registry; FIFO cost slices. |
| Projects return | same route lines 411–489: received movement with NULL purchase rate, optional new reservation, return insert | Verify original issue and original physical identity, optional restock reservation, cumulative return caps, original cost slices; never treat as purchase. |
| Inventory transfer | public.transfer_inventory_stock + public.apply_inventory_operation_movement | Parent registry stock_transfer, two leg movement IDs and independent request IDs. Matched item/unit/lot/location, opposing quantity, shared origin and distinct event ordinals. |
| Inventory reversal | public.reverse_inventory_stock + public.apply_inventory_operation_movement; project issue reversal guard | BLOCKED: exact original slice inversion and intervening layer availability not implemented. |
| Generic consumed / adjustment | public.post_inventory_stock | BLOCKED: non-project outbound and adjustment semantics need canonical extension; no invented cost. |
| Registration/initialization | registration route; register_inventory_item calls post_inventory_stock for opening; initialize_inventory_workspace; registration registry | BLOCKED: distinguish new receipt from opening, specific registry identity, cutoff and opening reconciliation. |
| Inventory lifecycle/configuration | archive/restore/delete_inventory_record, execute_inventory_lifecycle / execute_inventory_configuration, dependency guards | BLOCKED pending effect/lock/retention verification for finance-linked rows. |
| PO create/order/cancel | src/app/api/suppliers/route.ts; order locks, draft creation, order/cancel transition | Initial approved single-project/general version intents only, zero prior receipts. No draft commitment or retrospective attribution. Cancellation/approval and revision writer not wired. |
| Shared PO and PO tags | purchase_order_line_jobs has project_id metadata only | BLOCKED: no approved quantity shares or durable per-share receipt/reservation assignment in existing source. No guessed split. |
| PO receipt | suppliers route 215–336; PO row lock, line received increment, received movement, optional reservation, receipt insert | Check source joins, price, frozen version, quantity and receipt aggregate; separate exposure event and physical origin. One project or general receipt only. |
| Reservation release / issue / return exposure | Projects route and project_material_reservations; receipts may link one reservation | BLOCKED: approved allocation-to-reservation/issue/return lineage and release/cancel/reallocation parity required. Actual material issue cost is independent of purchasing exposure. |
| Change plan | src/lib/applyChangePlan.ts applyPlan/purchase; draft PO creation/update | BLOCKED for commitment transitions until approval/revision hooks; change budget not material actual. |
| Project closeout/checklist/production | projects/checklist, production-closeout, material-closeout, material requirements | Read/reconcile only; no duplicate actual from summary. Verify hidden/dynamic writes. |

All 33 lexical writer candidates in FIN.2D.1 remain tracked in the accompanying inventory JSON; lexical discovery is not exhaustive. Tests and maintenance scripts are not runtime entrypoints, but direct SQL test/writer paths matter for rehearsal.

## Future transaction integration contract

1. Existing authenticated transaction (requireTransactionAccess, selected workspace, session, active workspace/project and roles) remains mandatory; verify project authorization and least privilege. Pure evidence validation is NOT authentication.
2. Use one PoolClient and existing transaction boundary. Lock source records and Finance state in a reviewed global order consistent with stock reservation advisory locks and PO/project locks; do not add inconsistent or post-commit locking.
3. Load actual policy and cutoff, exact initial stock snapshot, immutable operation/registry, balances, all linked issue/return/receipt/transfer records, and prior Finance event receipts. For transfer, discover associations on BOTH legs. Never accept caller-provided completeness, rates or IDs.
4. Reconcile frozen evidence; retain a canonical immutable fingerprint and command receipt. Current replay supports exact frozen evidence snapshots, not rebuilding snapshots from subsequently changed mutable source rows. Persisted replay and stable source projections must be implemented.
5. A source mutation, verified Finance intent writes, exposure events and audit receipt must commit/rollback together. No caller can bypass financial posting after activation. Validate deferred conservation and enforce DB privileges, immutable history, concurrency, and replay at the DB.
6. Require full source coverage and test direct database writers; otherwise do not activate. Existing history is not backfilled. 095 remains sealed.

Current planner starts from zero material balances, accepts a bounded complete synthetic history, and checks pre/post quantity at each movement. It is not a scalable persistence reconstruction or authority for a live starting balance. Opening, reversal, adjustment, direct non-project consumption, and activation are intentionally unsupported. It also rejects post-cutoff backdating through FIN.2C. Timestamp tie ordering must be established by the database transaction/receipt sequence. PO basis approval is a fixture input, not a verified authenticated approval. PO receipt history uses accepted point-in-time line snapshots; current aggregate rows cannot reconstruct them. No guarantee of safe DDL or database execution is made here.
