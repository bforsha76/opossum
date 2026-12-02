import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import pg from 'pg';
import nextEnv from '@next/env';

// ============================================================
// OPOSSUM CORE
// Migration 017 — Inventory Transfer and Reversal Concurrency
// Isolated local test database only.
// ============================================================

nextEnv.loadEnvConfig(process.cwd(), true);

const url = new URL(process.env.DATABASE_URL);

assert.equal(url.hostname, '127.0.0.1');
assert.equal(url.port, '5432');
assert.equal(url.pathname, '/opossum_dev');
assert.equal(url.search, '');

url.pathname = '/opossum_dev_migration_test';

const pool = new pg.Pool({
    connectionString: url.toString(),
    max: 24,
    connectionTimeoutMillis: 5000,
    statement_timeout: 30000,
    lock_timeout: 15000
});

const uuid = randomUUID;

const w = uuid();
const owner = uuid();
const member = uuid();
const so = uuid();
const sm = uuid();
const cat = uuid();
const unit = uuid();
const whA = uuid();
const whB = uuid();

const locA = uuid();
const locB = uuid();
const locC = uuid();

const items = Array.from({ length: 16 }, uuid);

const q = (sql, args = []) => pool.query(sql, args);

const say = message => console.log('PASS: ' + message);

let verified = false;


// ============================================================
// TRANSACTION HELPERS
// ============================================================

function post(
    item,
    location,
    kind,
    amount,
    request = uuid(),
    actor = owner,
    session = so,
    client = pool
) {
    return client.query(
        `SELECT public.post_inventory_stock(
            $1,$2,$3,$4,$5,$6,NULL,$7,$8,$9
        ) AS result`,
        [
            w,
            actor,
            session,
            request,
            item,
            location,
            kind,
            String(amount),
            'QA 017 stock posting'
        ]
    ).then(r => r.rows[0].result);
}


function transfer(
    item,
    source,
    destination,
    amount,
    request = uuid(),
    actor = owner,
    session = so,
    client = pool
) {
    return client.query(
        `SELECT public.transfer_inventory_stock(
            $1,$2,$3,$4,$5,$6,$7,NULL,$8,$9
        ) AS result`,
        [
            w,
            actor,
            session,
            request,
            item,
            source,
            destination,
            String(amount),
            'QA 017 transfer'
        ]
    ).then(r => r.rows[0].result);
}


function reverse(
    movementId,
    transferId,
    request = uuid(),
    actor = owner,
    session = so,
    client = pool
) {
    return client.query(
        `SELECT public.reverse_inventory_stock(
            $1,$2,$3,$4,$5,$6,$7
        ) AS result`,
        [
            w,
            actor,
            session,
            request,
            movementId,
            transferId,
            'QA 017 reversal'
        ]
    ).then(r => r.rows[0].result);
}


// ============================================================
// ASSERTION HELPERS
// ============================================================

async function outcomes(
    promises,
    expectedSuccess,
    expectedError
) {
    const results = await Promise.allSettled(promises);

    const passed = results.filter(
        r => r.status === 'fulfilled'
    );

    const failed = results.filter(
        r => r.status === 'rejected'
    );

    for (const result of failed) {
        assert.equal(
            result.reason.code,
            expectedError,
            result.reason.message
        );
    }

    assert.equal(
        passed.length,
        expectedSuccess
    );

    return passed.map(r => r.value);
}


async function balance(
    item,
    location,
    expected
) {
    const result = await q(
        `SELECT count(*)::int AS n,
                coalesce(sum(quantity),0)::text AS quantity
         FROM public.inventory_stock_balances
         WHERE workspace_id=$1
           AND item_id=$2
           AND location_id=$3
           AND lot_id IS NULL`,
        [w, item, location]
    );

    assert.equal(result.rows[0].n, 1);

    assert.equal(
        result.rows[0].quantity,
        Number(expected).toFixed(6)
    );
}


async function total(item, expected) {
    const result = await q(
        `SELECT coalesce(sum(quantity),0)::text AS quantity
         FROM public.inventory_stock_balances
         WHERE workspace_id=$1
           AND item_id=$2`,
        [w, item]
    );

    assert.equal(
        Number(result.rows[0].quantity),
        expected
    );
}


async function transferCount(item, expected) {
    const result = await q(
        `SELECT count(*)::int AS n
         FROM public.inventory_stock_transfers
         WHERE workspace_id=$1
           AND item_id=$2`,
        [w, item]
    );

    assert.equal(result.rows[0].n, expected);
}


async function movementCount(item, expected) {
    const result = await q(
        `SELECT count(*)::int AS n
         FROM public.inventory_stock_movements
         WHERE workspace_id=$1
           AND item_id=$2`,
        [w, item]
    );

    assert.equal(result.rows[0].n, expected);
}


async function blocked(
    label,
    sql,
    args,
    operation,
    expectedCode
) {
    const a = await pool.connect();
    const b = await pool.connect();

    let pending;

    try {
        await a.query('BEGIN');
        await a.query(sql, args);

        const pid = (
            await b.query(
                'SELECT pg_backend_pid() AS pid'
            )
        ).rows[0].pid;

        pending = operation(b).then(
            value => ({ value }),
            error => ({ error })
        );

        let observed = false;

        for (let i = 0; i < 100; i++) {
            const result = await q(
                `SELECT pg_blocking_pids($1) AS blockers`,
                [pid]
            );

            if (
                result.rows[0].blockers.includes(a.processID)
            ) {
                observed = true;
                break;
            }

            await new Promise(
                resolve => setTimeout(resolve, 50)
            );
        }

        assert.ok(
            observed,
            'Expected database lock wait was not observed'
        );

        await a.query('COMMIT');

        const result = await pending;

        assert.equal(
            result.error?.code,
            expectedCode
        );

        say(label + ' (actual blocking observed)');

    } finally {
        await a.query('ROLLBACK').catch(() => {});

        if (pending) {
            await pending;
        }

        a.release();
        b.release();
    }
}


// ============================================================
// MAIN TEST EXECUTION
// ============================================================

try {

    // ========================================================
    // 01 — DATABASE SAFETY VERIFICATION
    // ========================================================

    const identity = (
        await q(
            `SELECT current_database() AS db,
                    host(inet_server_addr()) AS host,
                    inet_server_port() AS port`
        )
    ).rows[0];

    assert.deepEqual(identity, {
        db: 'opossum_dev_migration_test',
        host: '127.0.0.1',
        port: 5432
    });

    const migration = (
        await q(
            `SELECT count(*)::int AS n
             FROM public.schema_migrations
             WHERE version='017'`
        )
    ).rows[0];

    assert.equal(migration.n, 1);

    verified = true;

    say('Isolated test database and Migration 017 verified');


    // ========================================================
    // 02 — CREATE ISOLATED FICTIONAL FIXTURES
    // ========================================================

    const c = await pool.connect();

    try {
        await c.query('BEGIN');

        await c.query(
            `INSERT INTO public.workspaces(id,name,slug)
             VALUES($1,$2,$3)`,
            [
                w,
                'Inventory 017 concurrency QA',
                'inv017-concurrency-' + w
            ]
        );

        for (const [user, session, role] of [
            [owner, so, 'owner'],
            [member, sm, 'member']
        ]) {

            await c.query(
                `INSERT INTO public.users(
                    id,email,display_name
                 )
                 VALUES($1,$2,$3)`,
                [
                    user,
                    user + '@example.invalid',
                    'QA 017 ' + role
                ]
            );

            await c.query(
                `INSERT INTO public.workspace_members(
                    workspace_id,user_id,role
                 )
                 VALUES($1,$2,$3)`,
                [w, user, role]
            );

            await c.query(
                `INSERT INTO public.user_sessions(
                    id,user_id,token_hash,expires_at
                 )
                 VALUES(
                    $1,$2,$3,
                    clock_timestamp()+interval '1 hour'
                 )`,
                [
                    session,
                    user,
                    createHash('sha256')
                        .update(uuid())
                        .digest('hex')
                ]
            );
        }

        await c.query(
            `INSERT INTO public.inventory_categories(
                id,workspace_id,name
             )
             VALUES($1,$2,'QA Hardwood')`,
            [cat, w]
        );

        await c.query(
            `INSERT INTO public.inventory_units(
                id,workspace_id,code,name
             )
             VALUES($1,$2,'board ft','Board Feet')`,
            [unit, w]
        );

        await c.query(
            `INSERT INTO public.inventory_warehouses(
                id,workspace_id,code,name
             )
             VALUES
                ($1,$3,'QA-A','Warehouse A'),
                ($2,$3,'QA-B','Warehouse B')`,
            [whA, whB, w]
        );

        await c.query(
            `INSERT INTO public.inventory_locations(
                id,workspace_id,warehouse_id,code,name
             )
             VALUES
                ($1,$4,$5,'A','Location A'),
                ($2,$4,$5,'B','Location B'),
                ($3,$4,$6,'C','Location C')`,
            [
                locA,
                locB,
                locC,
                w,
                whA,
                whB
            ]
        );

        for (const item of items) {
            await c.query(
                `INSERT INTO public.opossum_records(
                    id,workspace_id,module_key,
                    record_type,created_by
                 )
                 VALUES($1,$2,'inventory','item',$3)`,
                [item, w, owner]
            );

            await c.query(
                `INSERT INTO public.inventory_items(
                    record_id,workspace_id,name,sku,
                    category_id,unit_id,unit_cost
                 )
                 VALUES(
                    $1,$2,'QA 017 Item',$3,$4,$5,0
                 )`,
                [item, w, item, cat, unit]
            );
        }

        await c.query('COMMIT');

    } catch (error) {
        await c.query('ROLLBACK');
        throw error;

    } finally {
        c.release();
    }

    console.log('QA workspace:', w);

    say('Isolated concurrency fixtures created');


    // ========================================================
    // 03 — COMPETING TRANSFERS
    // ========================================================

    await post(items[0], locA, 'received', 100);

    await outcomes([
        transfer(items[0], locA, locB, 80),
        transfer(
            items[0], locA, locC, 80,
            uuid(), member, sm
        )
    ], 1, '23514');

    await balance(items[0], locA, 20);
    await total(items[0], 100);
    await transferCount(items[0], 1);
    await movementCount(items[0], 3);

    say('Competing transfers prevented overtransfer');


    // ========================================================
    // 04 — TWENTY SIMULTANEOUS TRANSFERS
    // ========================================================

    await post(items[1], locA, 'received', 100);

    await outcomes(
        Array.from(
            { length: 20 },
            () => transfer(items[1], locA, locB, 5)
        ),
        20
    );

    await balance(items[1], locA, 0);
    await balance(items[1], locB, 100);
    await total(items[1], 100);
    await transferCount(items[1], 20);
    await movementCount(items[1], 41);

    say('20 concurrent transfers preserved exact quantities');


    // ========================================================
    // 05 — OPPOSING TRANSFER DIRECTIONS
    // ========================================================

    await post(items[2], locA, 'received', 100);
    await post(items[2], locB, 'received', 100);

    await outcomes(
        Array.from(
            { length: 20 },
            (_, i) => i % 2 === 0
                ? transfer(items[2], locA, locB, 5)
                : transfer(items[2], locB, locA, 5)
        ),
        20
    );

    await balance(items[2], locA, 100);
    await balance(items[2], locB, 100);
    await total(items[2], 200);
    await transferCount(items[2], 20);

    say('Opposing transfers completed without deadlocks');


    // ========================================================
    // 06 — CONCURRENT DESTINATION BALANCE CREATION
    // ========================================================

    await post(items[3], locA, 'received', 100);
    await post(items[3], locB, 'received', 100);

    await outcomes(
        Array.from(
            { length: 10 },
            (_, i) => transfer(
                items[3],
                i % 2 === 0 ? locA : locB,
                locC,
                5
            )
        ),
        10
    );

    await balance(items[3], locA, 75);
    await balance(items[3], locB, 75);
    await balance(items[3], locC, 50);
    await total(items[3], 200);

    say('Concurrent destination creation produced one balance');


    // ========================================================
    // 07 — IDENTICAL CONCURRENT TRANSFER REQUESTS
    // ========================================================

    await post(items[4], locA, 'received', 100);

    const identicalRequest = uuid();

    const transferReplies = await outcomes(
        Array.from(
            { length: 10 },
            () => transfer(
                items[4],
                locA,
                locB,
                25,
                identicalRequest
            )
        ),
        10
    );

    assert.equal(
        transferReplies.filter(r => !r.replayed).length,
        1
    );

    assert.equal(
        new Set(
            transferReplies.map(r => r.transferId)
        ).size,
        1
    );

    await balance(items[4], locA, 75);
    await balance(items[4], locB, 25);
    await transferCount(items[4], 1);
    await movementCount(items[4], 3);

    say('Identical transfer requests posted exactly once');


    // ========================================================
    // 08 — CONFLICTING TRANSFER REQUESTS
    // ========================================================

    await post(items[5], locA, 'received', 100);

    const conflictingRequest = uuid();

    const conflictWinner = await outcomes([
        transfer(
            items[5], locA, locB, 20,
            conflictingRequest
        ),
        transfer(
            items[5], locA, locB, 35,
            conflictingRequest
        )
    ], 1, '23505');

    const acceptedAmount =
        Number(conflictWinner[0].quantity);

    await balance(
        items[5], locA, 100 - acceptedAmount
    );

    await balance(
        items[5], locB, acceptedAmount
    );

    await transferCount(items[5], 1);

    say('Conflicting transfer request correctly rejected');


    // ========================================================
    // 09 — CONCURRENT INDIVIDUAL MOVEMENT REVERSALS
    // ========================================================

    const originalReceipt = await post(
        items[6], locA, 'received', 100
    );

    await outcomes(
        Array.from(
            { length: 10 },
            () => reverse(
                originalReceipt.movementId,
                null
            )
        ),
        1,
        '23505'
    );

    await balance(items[6], locA, 0);
    await movementCount(items[6], 2);

    say('Original movement reversed exactly once');


    // ========================================================
    // 10 — CONCURRENT COMPLETE TRANSFER REVERSALS
    // ========================================================

    await post(items[7], locA, 'received', 100);

    const originalTransfer = await transfer(
        items[7], locA, locB, 40
    );

    await outcomes(
        Array.from(
            { length: 10 },
            () => reverse(
                null,
                originalTransfer.transferId
            )
        ),
        1,
        '23505'
    );

    await balance(items[7], locA, 100);
    await balance(items[7], locB, 0);
    await total(items[7], 100);
    await movementCount(items[7], 5);

    say('Complete transfer reversed exactly once');


    // ========================================================
    // 11 — IDENTICAL CONCURRENT REVERSAL REQUESTS
    // ========================================================

    const replayReceipt = await post(
        items[8], locA, 'received', 100
    );

    const reversalRequest = uuid();

    const reversalReplies = await outcomes(
        Array.from(
            { length: 10 },
            () => reverse(
                replayReceipt.movementId,
                null,
                reversalRequest
            )
        ),
        10
    );

    assert.equal(
        reversalReplies.filter(r => !r.replayed).length,
        1
    );

    assert.equal(
        new Set(
            reversalReplies.map(r => r.reversalId)
        ).size,
        1
    );

    await balance(items[8], locA, 0);
    await movementCount(items[8], 2);

    say('Identical reversal requests replayed correctly');


    // ========================================================
    // 12 — CONCURRENT TRANSFER AND CONSUMPTION
    // ========================================================

    await post(items[9], locA, 'received', 100);

    await outcomes([
        transfer(items[9], locA, locB, 80),
        post(
            items[9], locA, 'consumed', 80,
            uuid(), member, sm
        )
    ], 1, '23514');

    await balance(items[9], locA, 20);

    say('Concurrent transfer and consumption protected stock');


    // ========================================================
    // 13 — CROSS-OPERATION REQUEST COLLISIONS
    // ========================================================

    await post(items[10], locA, 'received', 100);

    const crossRequest = uuid();

    await outcomes([
        post(
            items[10], locA, 'received', 10,
            crossRequest
        ),
        transfer(
            items[10], locA, locB, 10,
            crossRequest
        )
    ], 1, '23505');

    const crossIdentity = (
        await q(
            `SELECT (
                (SELECT count(*)
                 FROM public.inventory_stock_movements
                 WHERE workspace_id=$1
                   AND request_id=$2)
                +
                (SELECT count(*)
                 FROM public.inventory_stock_transfers
                 WHERE workspace_id=$1
                   AND request_id=$2)
                +
                (SELECT count(*)
                 FROM public.inventory_stock_reversals
                 WHERE workspace_id=$1
                   AND request_id=$2)
             )::int AS n`,
            [w, crossRequest]
        )
    ).rows[0];

    assert.equal(crossIdentity.n, 1);

    say('Concurrent receipt and transfer request collision protected');


    // Transfer versus reversal request collision.

    await post(items[11], locA, 'received', 100);

    const collisionReceipt = await post(
        items[11], locA, 'received', 20
    );

    const operationRequest = uuid();

    await outcomes([
        transfer(
            items[11], locA, locB, 10,
            operationRequest
        ),
        reverse(
            collisionReceipt.movementId,
            null,
            operationRequest
        )
    ], 1, '23505');

    const operationIdentity = (
        await q(
            `SELECT (
                (SELECT count(*)
                 FROM public.inventory_stock_movements
                 WHERE workspace_id=$1
                   AND request_id=$2)
                +
                (SELECT count(*)
                 FROM public.inventory_stock_transfers
                 WHERE workspace_id=$1
                   AND request_id=$2)
                +
                (SELECT count(*)
                 FROM public.inventory_stock_reversals
                 WHERE workspace_id=$1
                   AND request_id=$2)
             )::int AS n`,
            [w, operationRequest]
        )
    ).rows[0];

    assert.equal(operationIdentity.n, 1);

    say('Concurrent transfer and reversal request collision protected');


    // ========================================================
    // 14 — CONCURRENT SESSION REVOCATION
    // ========================================================

    await post(items[12], locA, 'received', 100);

    await blocked(
        'Session revocation wins',
        `UPDATE public.user_sessions
         SET revoked_at=clock_timestamp()
         WHERE id=$1`,
        [sm],
        client => transfer(
            items[12], locA, locB, 10,
            uuid(), member, sm, client
        ),
        '28000'
    );

    await q(
        `UPDATE public.user_sessions
         SET revoked_at=NULL
         WHERE id=$1`,
        [sm]
    );

    await balance(items[12], locA, 100);
    await transferCount(items[12], 0);


    // ========================================================
    // 15 — CONCURRENT MEMBERSHIP SUSPENSION
    // ========================================================

    await post(items[13], locA, 'received', 100);

    await blocked(
        'Membership suspension wins',
        `UPDATE public.workspace_members
         SET status='suspended'
         WHERE workspace_id=$1
           AND user_id=$2`,
        [w, member],
        client => transfer(
            items[13], locA, locB, 10,
            uuid(), member, sm, client
        ),
        '42501'
    );

    await q(
        `UPDATE public.workspace_members
         SET status='active'
         WHERE workspace_id=$1
           AND user_id=$2`,
        [w, member]
    );

    await balance(items[13], locA, 100);
    await transferCount(items[13], 0);


    // ========================================================
    // 16 — CONCURRENT ITEM ARCHIVAL
    // ========================================================

    await post(items[14], locA, 'received', 100);

    await blocked(
        'Item archival wins',
        `UPDATE public.opossum_records
         SET lifecycle_status='archived',
             archived_at=clock_timestamp()
         WHERE id=$1`,
        [items[14]],
        client => transfer(
            items[14], locA, locB, 10,
            uuid(), member, sm, client
        ),
        '55000'
    );

    await balance(items[14], locA, 100);
    await transferCount(items[14], 0);


    // ========================================================
    // 17 — CONCURRENT REVERSAL SESSION REVOCATION
    // ========================================================

    const protectedReceipt = await post(
        items[15], locA, 'received', 100
    );

    await blocked(
        'Reversal session revocation wins',
        `UPDATE public.user_sessions
         SET revoked_at=clock_timestamp()
         WHERE id=$1`,
        [so],
        client => reverse(
            protectedReceipt.movementId,
            null,
            uuid(),
            owner,
            so,
            client
        ),
        '28000'
    );

    await balance(items[15], locA, 100);
    await movementCount(items[15], 1);


    // ========================================================
    // 18 — LEDGER RECONCILIATION
    // ========================================================

    const ledger = (
        await q(
            `SELECT count(*)::int AS discrepancies
             FROM public.inventory_stock_balances b
             LEFT JOIN (
                 SELECT balance_id,
                        sum(quantity_change) AS net
                 FROM public.inventory_stock_movements
                 WHERE workspace_id=$1
                 GROUP BY balance_id
             ) m ON m.balance_id=b.id
             WHERE b.workspace_id=$1
               AND b.quantity IS DISTINCT FROM m.net`,
            [w]
        )
    ).rows[0];

    assert.equal(ledger.discrepancies, 0);

    say('All stock balances reconcile with movement ledger');


    // Verify transfer quantity conservation.

    const conservation = (
        await q(
            `SELECT count(*)::int AS discrepancies
             FROM public.inventory_stock_transfers t
             JOIN public.inventory_stock_movements mo
               ON mo.workspace_id=t.workspace_id
              AND mo.id=t.outgoing_movement_id
             JOIN public.inventory_stock_movements mi
               ON mi.workspace_id=t.workspace_id
              AND mi.id=t.incoming_movement_id
             WHERE t.workspace_id=$1
               AND (
                   mo.quantity_change <> -t.quantity
                   OR mi.quantity_change <> t.quantity
                   OR mo.quantity_change
                      + mi.quantity_change <> 0
               )`,
            [w]
        )
    ).rows[0];

    assert.equal(conservation.discrepancies, 0);

    say('All transfer movements conserve inventory');


    // Verify reversal quantities.

    const reversalIntegrity = (
        await q(
            `SELECT count(*)::int AS discrepancies
             FROM public.inventory_stock_reversals r
             JOIN public.inventory_stock_movements original
               ON original.workspace_id=r.workspace_id
              AND original.id=r.original_movement_id
             JOIN public.inventory_stock_movements corrective
               ON corrective.workspace_id=r.workspace_id
              AND corrective.id=r.reversal_movement_id
             WHERE r.workspace_id=$1
               AND (
                   corrective.quantity_change
                       <> -original.quantity_change
                   OR corrective.balance_id
                       <> original.balance_id
               )`,
            [w]
        )
    ).rows[0];

    assert.equal(reversalIntegrity.discrepancies, 0);

    const transferReversalIntegrity = (
        await q(
            `SELECT count(*)::int AS discrepancies
             FROM public.inventory_stock_reversals r
             JOIN public.inventory_stock_transfers t
               ON t.workspace_id=r.workspace_id
              AND t.id=r.original_transfer_id
             JOIN public.inventory_stock_movements mo
               ON mo.workspace_id=r.workspace_id
              AND mo.id=r.reversal_outgoing_movement_id
             JOIN public.inventory_stock_movements mi
               ON mi.workspace_id=r.workspace_id
              AND mi.id=r.reversal_incoming_movement_id
             WHERE r.workspace_id=$1
               AND (
                   mo.quantity_change <> -t.quantity
                   OR mi.quantity_change <> t.quantity
                   OR mo.location_id
                       <> t.destination_location_id
                   OR mi.location_id
                       <> t.source_location_id
               )`,
            [w]
        )
    ).rows[0];

    assert.equal(
        transferReversalIntegrity.discrepancies,
        0
    );

    say('All reversal quantities reconcile');


    // Verify that internal movements belong to exactly one
    // permanent transfer or reversal relationship.

    const orphanMovements = (
        await q(
            `WITH linked AS (
                SELECT outgoing_movement_id AS id
                FROM public.inventory_stock_transfers
                WHERE workspace_id=$1

                UNION ALL

                SELECT incoming_movement_id
                FROM public.inventory_stock_transfers
                WHERE workspace_id=$1

                UNION ALL

                SELECT reversal_movement_id
                FROM public.inventory_stock_reversals
                WHERE workspace_id=$1

                UNION ALL

                SELECT reversal_outgoing_movement_id
                FROM public.inventory_stock_reversals
                WHERE workspace_id=$1

                UNION ALL

                SELECT reversal_incoming_movement_id
                FROM public.inventory_stock_reversals
                WHERE workspace_id=$1
             )
             SELECT count(*)::int AS discrepancies
             FROM public.inventory_stock_movements m
             WHERE m.workspace_id=$1
               AND m.kind IN (
                   'transfer_out','transfer_in',
                   'reversal_out','reversal_in'
               )
               AND (
                   SELECT count(*)
                   FROM linked
                   WHERE linked.id=m.id
               ) <> 1`,
            [w]
        )
    ).rows[0];

    assert.equal(orphanMovements.discrepancies, 0);

    say('No orphaned or multiply linked internal movements');


    // ========================================================
    // 19 — AUDIT AND AUTHORIZATION RECONCILIATION
    // ========================================================

    const counts = (
        await q(
            `SELECT
                (SELECT count(*)::int
                 FROM public.inventory_stock_balances
                 WHERE workspace_id=$1) AS balances,

                (SELECT count(*)::int
                 FROM public.inventory_stock_movements
                 WHERE workspace_id=$1) AS movements,

                (SELECT count(*)::int
                 FROM public.inventory_stock_transfers
                 WHERE workspace_id=$1) AS transfers,

                (SELECT count(*)::int
                 FROM public.inventory_stock_reversals
                 WHERE workspace_id=$1) AS reversals,

                (SELECT count(*)::int
                 FROM public.opossum_audit_log
                 WHERE workspace_id=$1
                   AND module_key='inventory') AS audits,

                (SELECT count(*)::int
                 FROM public.inventory_post_authorizations
                 WHERE workspace_id=$1) AS stock_gates,

                (SELECT count(*)::int
                 FROM public.inventory_operation_authorizations
                 WHERE workspace_id=$1) AS operation_gates,

                (SELECT count(*)::int
                 FROM public.inventory_stock_balances
                 WHERE workspace_id=$1
                   AND quantity<0) AS negative_balances`,
            [w]
        )
    ).rows[0];

    assert.equal(counts.stock_gates, 0);
    assert.equal(counts.operation_gates, 0);
    assert.equal(counts.negative_balances, 0);

    assert.equal(
        counts.audits,
        counts.movements
            + counts.transfers
            + counts.reversals
    );

    say('Audit records and authorization cleanup verified');


    // ========================================================
    // FINAL RESULTS
    // ========================================================

    console.log('');
    console.log('==========================================');
    console.log('MIGRATION 017 CONCURRENCY RESULTS');
    console.log('==========================================');

    console.log(counts);

    console.log('Ledger discrepancies: 0');
    console.log('Transfer discrepancies: 0');
    console.log('Reversal discrepancies: 0');
    console.log('Orphaned internal movements: 0');

    console.log('==========================================');

    say('All Migration 017 concurrency tests completed');

} catch (error) {

    console.error(
        'FAIL:',
        error.message,
        'SQLSTATE:',
        error.code ?? 'n/a'
    );

    console.error(error.stack);

    process.exitCode = 1;

} finally {

    try {

        if (verified) {

            await q(
                `UPDATE public.user_sessions
                 SET revoked_at=clock_timestamp()
                 WHERE user_id IN ($1,$2)`,
                [owner, member]
            );

            await q(
                `UPDATE public.users
                 SET status='disabled'
                 WHERE id IN ($1,$2)`,
                [owner, member]
            );

            console.log(
                'QA sessions revoked and users disabled.'
            );

            console.log(
                'Immutable test history retained.'
            );
        }

    } catch (error) {

        console.error(
            'QA cleanup failed:',
            error.message
        );

        process.exitCode = 1;
    }

    await pool.end();
}