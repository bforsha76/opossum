import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import pg from 'pg';
import nextEnv from '@next/env';

// ============================================================
// OPOSSUM CORE
// Migration 019 - Shared Inventory Request Registry
// Automated concurrency validation
//
// Isolated local migration test database only.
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

const q = (sql, args = []) =>
    pool.query(sql, args);

const say = message =>
    console.log('PASS: ' + message);

const delay = ms =>
    new Promise(resolve => setTimeout(resolve, ms));

const owner = uuid();
const session = uuid();

const fixtures = [];

let verified = false;

let migration020 = false;
let originalRegistryCount = 0;
let originalTransactionCount = 0;


// ============================================================
// SECTION 1: SHARED DATABASE HELPERS
// ============================================================

async function expectError(operation, codes) {

    const allowed = Array.isArray(codes)
        ? codes
        : [codes];

    await assert.rejects(

        operation,

        error => {

            assert.ok(

                allowed.includes(error.code),

                `Expected ${allowed.join(' or ')}, ` +
                `received ${error.code}: ${error.message}`

            );

            return true;

        }

    );

}


async function post(
    fixture,
    request,
    amount = 10,
    kind = 'received',
    client = pool,
    item = fixture.itemA
) {

    const result = await client.query(

        `SELECT public.post_inventory_stock(
            $1,$2,$3,$4,$5,$6,
            NULL::uuid,
            $7,$8,$9
         ) AS result`,

        [
            fixture.workspace,
            owner,
            session,
            request,
            item,
            fixture.source,
            kind,
            amount,
            'Migration 019 concurrency QA'
        ]

    );

    return result.rows[0].result;

}


async function transfer(
    fixture,
    request,
    amount = 10,
    client = pool,
    item = fixture.itemB
) {

    const result = await client.query(

        `SELECT public.transfer_inventory_stock(
            $1,$2,$3,$4,$5,$6,$7,
            NULL::uuid,
            $8,$9
         ) AS result`,

        [
            fixture.workspace,
            owner,
            session,
            request,
            item,
            fixture.source,
            fixture.destination,
            amount,
            'Migration 019 concurrency transfer'
        ]

    );

    return result.rows[0].result;

}


async function reverse(
    fixture,
    request,
    originalMovement,
    client = pool
) {

    const result = await client.query(

        `SELECT public.reverse_inventory_stock(
            $1,$2,$3,$4,$5,
            NULL::uuid,
            $6
         ) AS result`,

        [
            fixture.workspace,
            owner,
            session,
            request,
            originalMovement,
            'Migration 019 concurrency reversal'
        ]

    );

    return result.rows[0].result;

}


// ============================================================
// SECTION 2: REGISTRY AND LEDGER HELPERS
// ============================================================

async function registryEntry(workspace, request) {

    const result = await q(

        `SELECT *
         FROM public.inventory_request_registry
         WHERE workspace_id=$1
           AND request_id=$2`,

        [workspace, request]

    );

    assert.ok(result.rowCount <= 1);

    return result.rows[0] ?? null;

}


async function requestRecordCount(
    workspace,
    request
) {

    const result = await q(

        `SELECT

            (SELECT count(*)::int
             FROM public.inventory_stock_movements
             WHERE workspace_id=$1
               AND request_id=$2)

            +

            (SELECT count(*)::int
             FROM public.inventory_stock_transfers
             WHERE workspace_id=$1
               AND request_id=$2)

            +

            (SELECT count(*)::int
             FROM public.inventory_stock_reversals
              WHERE workspace_id=$1
                AND request_id=$2)

            ${migration020 ? `
                +
                (SELECT count(*)::int
                 FROM public.inventory_item_registrations
                 WHERE workspace_id=$1
                   AND request_id=$2)
            ` : ''}

            AS total`,

        [workspace, request]

    );

    return result.rows[0].total;

}


async function assertRequest(
    fixture,
    request,
    type,
    operationId
) {

    const entry = await registryEntry(
        fixture.workspace,
        request
    );

    assert.ok(entry);

    assert.equal(
        entry.operation_type,
        type
    );

    assert.equal(
        entry.operation_id,
        operationId
    );

    assert.equal(

        await requestRecordCount(
            fixture.workspace,
            request
        ),

        1

    );

}


async function stockTotal(
    fixture,
    item
) {

    const result = await q(

        `SELECT coalesce(sum(quantity),0)::text
                    AS quantity

         FROM public.inventory_stock_balances

         WHERE workspace_id=$1
           AND item_id=$2`,

        [
            fixture.workspace,
            item
        ]

    );

    // All test quantities are small integers.
    // Production quantities remain PostgreSQL NUMERIC.

    return Number(result.rows[0].quantity);

}


async function snapshot(workspace) {

    const result = await q(

        `SELECT jsonb_build_object(

            'registry', (
                SELECT jsonb_agg(
                    to_jsonb(r)
                    ORDER BY r.request_id
                )
                FROM public.inventory_request_registry r
                WHERE r.workspace_id=$1
            ),

            'balances', (
                SELECT jsonb_agg(
                    to_jsonb(b)
                    ORDER BY b.id
                )
                FROM public.inventory_stock_balances b
                WHERE b.workspace_id=$1
            ),

            'movements', (
                SELECT jsonb_agg(
                    to_jsonb(m)
                    ORDER BY m.id
                )
                FROM public.inventory_stock_movements m
                WHERE m.workspace_id=$1
            ),

            'transfers', (
                SELECT jsonb_agg(
                    to_jsonb(t)
                    ORDER BY t.id
                )
                FROM public.inventory_stock_transfers t
                WHERE t.workspace_id=$1
            ),

            'reversals', (
                SELECT jsonb_agg(
                    to_jsonb(r)
                    ORDER BY r.id
                )
                FROM public.inventory_stock_reversals r
                WHERE r.workspace_id=$1
            ),

            ${migration020 ? `
            'registrations', (
                SELECT jsonb_agg(
                    to_jsonb(r)
                    ORDER BY r.id
                )
                FROM public.inventory_item_registrations r
                WHERE r.workspace_id=$1
            ),

            'items', (
                SELECT jsonb_agg(
                    to_jsonb(i)
                    ORDER BY i.record_id
                )
                FROM public.inventory_items i
                WHERE i.workspace_id=$1
            ),

            'reference_sequences', (
                SELECT jsonb_agg(
                    to_jsonb(s)
                    ORDER BY s.workspace_id
                )
                FROM public.inventory_reference_sequences s
                WHERE s.workspace_id=$1
            ),
            ` : ''}

            'audits', (
                SELECT jsonb_agg(
                    to_jsonb(a)
                    ORDER BY a.id
                )
                FROM public.opossum_audit_log a
                WHERE a.workspace_id=$1
            )

         ) AS snapshot`,

        [workspace]

    );

    return result.rows[0].snapshot;

}


// ============================================================
// SECTION 3: DATABASE LOCK OBSERVATION
// ============================================================

async function assertBlocking(
    waitingPid,
    blockerPid
) {

    let observed = false;

    for (let i = 0; i < 100; i++) {

        const result = await q(

            `SELECT pg_blocking_pids($1)
                    AS blockers`,

            [waitingPid]

        );

        if (

            result.rows[0].blockers.includes(
                blockerPid
            )

        ) {

            observed = true;
            break;

        }

        await delay(50);

    }

    assert.ok(

        observed,

        'Expected database blocking was not observed'

    );

}


// ============================================================
// SECTION 4: FICTIONAL WORKSPACE CREATION
// ============================================================

async function createFixture(label) {

    const fixture = {

        label,

        workspace: uuid(),

        itemA: uuid(),

        itemB: uuid(),

        destination: uuid(),

        source: null,

        originalMovement: null

    };

    fixtures.push(fixture);

    const client = await pool.connect();

    try {

        await client.query('BEGIN');

        await client.query(

            `INSERT INTO public.workspaces(
                id,name,slug
             )
             VALUES($1,$2,$3)`,

            [
                fixture.workspace,
                'Inventory 019 QA ' + label,
                'inv019-qa-' + fixture.workspace
            ]

        );

        await client.query(

            `INSERT INTO public.workspace_members(
                workspace_id,user_id,role
             )
             VALUES($1,$2,'owner')`,

            [
                fixture.workspace,
                owner
            ]

        );

        await client.query(

            `SELECT public.initialize_inventory_workspace(
                $1,$2,$3
             )`,

            [
                fixture.workspace,
                owner,
                session
            ]

        );

        const warehouse = (

            await client.query(

                `SELECT id
                 FROM public.inventory_warehouses
                 WHERE workspace_id=$1
                   AND code='MAIN'`,

                [fixture.workspace]

            )

        ).rows[0].id;

        fixture.source = (

            await client.query(

                `SELECT id
                 FROM public.inventory_locations
                 WHERE workspace_id=$1
                   AND warehouse_id=$2
                   AND code='GENERAL'`,

                [
                    fixture.workspace,
                    warehouse
                ]

            )

        ).rows[0].id;

        await client.query(

            `INSERT INTO public.inventory_locations(
                id,workspace_id,warehouse_id,code,name
             )
             VALUES(
                $1,$2,$3,
                'SECONDARY',
                'Secondary Storage'
             )`,

            [
                fixture.destination,
                fixture.workspace,
                warehouse
            ]

        );

        const category = (

            await client.query(

                `SELECT id
                 FROM public.inventory_categories
                 WHERE workspace_id=$1
                   AND name='Hardware'`,

                [fixture.workspace]

            )

        ).rows[0].id;

        const unit = (

            await client.query(

                `SELECT id
                 FROM public.inventory_units
                 WHERE workspace_id=$1
                   AND code='each'`,

                [fixture.workspace]

            )

        ).rows[0].id;

        for (const [index, item] of [

            fixture.itemA,
            fixture.itemB

        ].entries()) {

            if (migration020) {

                const payload = {

                    name: 'QA Inventory Item ' + index,

                    sku: 'QA-019-' + index,

                    categoryId: category,

                    unitId: unit,

                    unitCost: 2.50,

                    registrationMode: 'deferred'

                };

                const response = await client.query(`

                    SELECT public.register_inventory_item(
                        $1,$2,$3,$4,$5::jsonb
                    ) AS result

                `, [

                    fixture.workspace,
                    owner,
                    session,
                    uuid(),
                    JSON.stringify(payload)

                ]);

                const result = response.rows[0].result;

                assert.ok(result.itemId);

                assert.equal(result.replayed, false);

                assert.equal(
                    Number(result.openingQuantity),
                    0
                );

                assert.equal(
                    result.openingMovementId,
                    null
                );

                assert.equal(

                    result.referenceNumber,

                    'INV-' +
                    String(index + 1).padStart(6, '0')

                );

                if (index === 0) {

                    fixture.itemA = result.itemId;

                } else {

                    fixture.itemB = result.itemId;

                }

            } else {

                await client.query(`

                    INSERT INTO public.opossum_records(
                        id,
                        workspace_id,
                        module_key,
                        record_type,
                        created_by
                    )

                    VALUES(
                        $1,$2,'inventory','item',$3
                    )

                `, [

                    item,
                    fixture.workspace,
                    owner

                ]);

                await client.query(`

                    INSERT INTO public.inventory_items(
                        record_id,
                        workspace_id,
                        reference_number,
                        name,
                        sku,
                        category_id,
                        unit_id,
                        unit_cost
                    )

                    VALUES(
                        $1,$2,$3,$4,$5,$6,$7,2.50
                    )

                `, [

                    item,

                    fixture.workspace,

                    'INV-' +
                    String(index + 1).padStart(6, '0'),

                    'QA Inventory Item ' + index,

                    'QA-019-' + index,

                    category,

                    unit

                ]);

            }

        }

        if (migration020) {

            const fixtureCounts = (

                await client.query(`

                    SELECT

                        (
                            SELECT count(*)::int
                            FROM public.inventory_items
                            WHERE workspace_id=$1
                        ) AS items,

                        (
                            SELECT count(*)::int
                            FROM public.inventory_item_registrations
                            WHERE workspace_id=$1
                        ) AS registrations,

                        (
                            SELECT count(*)::int
                            FROM public.inventory_stock_movements
                            WHERE workspace_id=$1
                        ) AS movements,

                        (
                            SELECT count(*)::int
                            FROM public.inventory_stock_balances
                            WHERE workspace_id=$1
                        ) AS balances

                `, [fixture.workspace])

            ).rows[0];

            assert.deepEqual(fixtureCounts, {

                items: 2,

                registrations: 2,

                movements: 0,

                balances: 0

            });

        }

        await client.query('COMMIT');

    } catch (error) {

        await client.query('ROLLBACK');

        throw error;

    } finally {

        client.release();

    }

    // Seed separate items to prevent an item-level lock
    // from being the only reason a collision is rejected.

    await post(

        fixture,

        uuid(),

        1000,

        'received',

        pool,

        fixture.itemA

    );

    const initialB = await post(

        fixture,

        uuid(),

        1000,

        'received',

        pool,

        fixture.itemB

    );

    fixture.originalMovement =
        initialB.movementId;

    console.log(

        'QA workspace:',

        label,

        fixture.workspace

    );

    return fixture;

}


// ============================================================
// SECTION 5: CROSS-OPERATION COLLISION HELPER
// ============================================================

function invokeOperation(
    fixture,
    type,
    request,
    client
) {

    if (type === 'stock_movement') {

        return post(

            fixture,

            request,

            10,

            'received',

            client,

            fixture.itemA

        );

    }

    if (type === 'stock_transfer') {

        return transfer(

            fixture,

            request,

            10,

            client,

            fixture.itemB

        );

    }

    if (type === 'stock_reversal') {

        return reverse(

            fixture,

            request,

            fixture.originalMovement,

            client

        );

    }

    throw new Error(
        'Unsupported operation type: ' + type
    );

}


function operationId(type, result) {

    if (type === 'stock_movement') {
        return result.movementId;
    }

    if (type === 'stock_transfer') {
        return result.transferId;
    }

    if (type === 'stock_reversal') {
        return result.reversalId;
    }

    throw new Error(
        'Unsupported operation type'
    );

}


async function collisionRace(
    isolation,
    firstType,
    secondType
) {

    const fixture = await createFixture(

        isolation.replaceAll(' ', '-') +

        '-' + firstType +

        '-vs-' + secondType

    );

    const request = uuid();

    const a = await pool.connect();
    const b = await pool.connect();

    let pending;

    try {

        await a.query(

            `BEGIN ISOLATION LEVEL ${isolation}`

        );

        await b.query(

            `BEGIN ISOLATION LEVEL ${isolation}`

        );

        // Establish B's transaction snapshot before
        // transaction A commits the request.

        await b.query(

            `SELECT count(*)
             FROM public.inventory_request_registry
             WHERE workspace_id=$1
               AND request_id=$2`,

            [
                fixture.workspace,
                request
            ]

        );

        const first = await invokeOperation(

            fixture,

            firstType,

            request,

            a

        );

        assert.equal(
            first.replayed,
            false
        );

        pending = invokeOperation(

            fixture,

            secondType,

            request,

            b

        ).then(

            result => ({ result }),

            error => ({ error })

        );

        await assertBlocking(

            b.processID,

            a.processID

        );

        await a.query('COMMIT');

        const second = await pending;

        assert.ok(

            second.error,

            'Conflicting operation unexpectedly succeeded'

        );

        const acceptedCodes =

            isolation === 'READ COMMITTED'

                ? ['23505']

                : ['23505', '40001'];

        assert.ok(

            acceptedCodes.includes(
                second.error.code
            ),

            second.error.message

        );

        await b.query('ROLLBACK');

        await assertRequest(

            fixture,

            request,

            firstType,

            operationId(firstType, first)

        );

        const beforeRetry = await snapshot(
            fixture.workspace
        );

        // A fresh transaction must recognize the
        // already committed cross-operation request.

        await expectError(

            invokeOperation(

                fixture,

                secondType,

                request,

                pool

            ),

            '23505'

        );

        assert.deepEqual(

            await snapshot(fixture.workspace),

            beforeRetry

        );

        say(

            isolation + ': ' +

            firstType + ' defeats ' + secondType +

            ' [' + second.error.code + ']' +

            ' - actual blocking observed'

        );

    } finally {

        await a.query('ROLLBACK')
            .catch(() => {});

        if (pending) {
            await pending;
        }

        await b.query('ROLLBACK')
            .catch(() => {});

        a.release();
        b.release();

    }

}


// ============================================================
// SECTION 6: GLOBAL RECONCILIATION
// ============================================================

async function globalReconciliation() {

    return (

        await q(

            `WITH transactions AS (

                SELECT
                    workspace_id,
                    request_id,
                    'stock_movement'::text
                        AS operation_type,
                    id AS operation_id,
                    created_at

                FROM public.inventory_stock_movements

                UNION ALL

                SELECT
                    workspace_id,
                    request_id,
                    'stock_transfer'::text,
                    id,
                    created_at

                FROM public.inventory_stock_transfers

                UNION ALL

                SELECT
                    workspace_id,
                    request_id,
                    'stock_reversal'::text,
                    id,
                    created_at

                FROM public.inventory_stock_reversals

                ${migration020 ? `

                    UNION ALL

                    SELECT
                        workspace_id,
                        request_id,
                        'item_registration'::text,
                        id,
                        created_at

                    FROM public.inventory_item_registrations

                ` : ''}

             )

             SELECT

                (SELECT count(*)::int
                 FROM transactions)
                    AS transactions,

                (SELECT count(*)::int
                 FROM public.inventory_request_registry)
                    AS registry,

                (
                    SELECT count(*)::int

                    FROM transactions t

                    FULL OUTER JOIN
                        public.inventory_request_registry r

                      ON r.workspace_id=t.workspace_id
                     AND r.request_id=t.request_id

                    WHERE t.request_id IS NULL

                       OR r.request_id IS NULL

                       OR t.operation_type
                            IS DISTINCT FROM r.operation_type

                       OR t.operation_id
                            IS DISTINCT FROM r.operation_id

                       OR t.created_at
                            IS DISTINCT FROM r.created_at

                ) AS discrepancies,

                (
                    SELECT count(*)::int

                    FROM (

                        SELECT workspace_id,request_id

                        FROM transactions

                        GROUP BY workspace_id,request_id

                        HAVING count(*)>1

                    ) duplicates

                ) AS duplicate_requests`

        )

    ).rows[0];

}


// ============================================================
// SECTION 7: MAIN TEST EXECUTION
// ============================================================

try {

    // ========================================================
    // TEST 01: DATABASE SAFETY
    // ========================================================

    const identity = (

        await q(

            `SELECT
                current_database() AS db,
                host(inet_server_addr()) AS host,
                inet_server_port() AS port`

        )

    ).rows[0];

    assert.deepEqual(identity, {

        db: 'opossum_dev_migration_test',

        host: '127.0.0.1',

        port: 5432

    });

    const migrations = (

        await q(

            `SELECT count(*)::int AS n

             FROM public.schema_migrations

             WHERE version='019'`

        )

    ).rows[0];

    assert.equal(migrations.n, 1);

    migration020 = (
        await q(`
            SELECT EXISTS(
                SELECT 1
                FROM public.schema_migrations
                WHERE version = '020'
            ) AS installed
        `)
    ).rows[0].installed;

    console.log(
        'Migration 020 compatibility mode:',
        migration020
    );

    verified = true;

    say(

        'Isolated test database and Migration 019 verified'

    );


    // ========================================================
    // TEST 02: HISTORICAL BACKFILL BASELINE
    // ========================================================

    const baseline =
        await globalReconciliation();

    assert.equal(

        baseline.registry,

        baseline.transactions

    );

    assert.equal(
        baseline.discrepancies,
        0
    );

    assert.equal(
        baseline.duplicate_requests,
        0
    );

    originalRegistryCount =
        baseline.registry;

    originalTransactionCount =
        baseline.transactions;

    console.log(
        'Historical registry baseline:',
        baseline
    );

    say(
        'Historical registry baseline reconciled'
    );


    // ========================================================
    // TEST 03: CREATE AUTHENTICATED QA USER
    // ========================================================

    await q(

        `INSERT INTO public.users(
            id,email,display_name
         )
         VALUES($1,$2,$3)`,

        [
            owner,
            owner + '@example.invalid',
            'Inventory 019 Concurrency QA'
        ]

    );

    await q(

        `INSERT INTO public.user_sessions(
            id,user_id,token_hash,expires_at
         )
         VALUES(
            $1,$2,$3,
            clock_timestamp()+interval '1 hour'
         )`,

        [
            session,
            owner,
            createHash('sha256')
                .update(uuid())
                .digest('hex')
        ]

    );

    say(
        'Authenticated fictional QA user created'
    );


    // ========================================================
    // TEST 04: TWENTY IDENTICAL MOVEMENT REQUESTS
    // ========================================================

    {

        const fixture =
            await createFixture(
                'identical-movements'
            );

        const request = uuid();

        const before = await stockTotal(

            fixture,

            fixture.itemA

        );

        const results = await Promise.allSettled(

            Array.from(

                { length: 20 },

                () => post(

                    fixture,

                    request,

                    25

                )

            )

        );

        assert.equal(

            results.filter(

                r => r.status === 'fulfilled'

            ).length,

            20

        );

        const replies =
            results.map(r => r.value);

        const originals = replies.filter(

            r => r.replayed === false

        );

        assert.equal(
            originals.length,
            1
        );

        assert.equal(

            new Set(

                replies.map(r => r.movementId)

            ).size,

            1

        );

        await assertRequest(

            fixture,

            request,

            'stock_movement',

            originals[0].movementId

        );

        assert.equal(

            await stockTotal(

                fixture,

                fixture.itemA

            ),

            before + 25

        );

        say(

            '20 identical movement requests produced one committed operation'

        );

    }


    // ========================================================
    // TEST 05: TWENTY IDENTICAL TRANSFER REQUESTS
    // ========================================================

    {

        const fixture =
            await createFixture(
                'identical-transfers'
            );

        const request = uuid();

        const before = await stockTotal(

            fixture,

            fixture.itemB

        );

        const results = await Promise.allSettled(

            Array.from(

                { length: 20 },

                () => transfer(

                    fixture,

                    request,

                    25

                )

            )

        );

        assert.equal(

            results.filter(

                r => r.status === 'fulfilled'

            ).length,

            20

        );

        const replies =
            results.map(r => r.value);

        const originals = replies.filter(

            r => r.replayed === false

        );

        assert.equal(
            originals.length,
            1
        );

        assert.equal(

            new Set(

                replies.map(r => r.transferId)

            ).size,

            1

        );

        await assertRequest(

            fixture,

            request,

            'stock_transfer',

            originals[0].transferId

        );

        assert.equal(

            await stockTotal(

                fixture,

                fixture.itemB

            ),

            before

        );

        say(

            '20 identical transfer requests produced one committed transfer'

        );

    }


    // ========================================================
    // TEST 06: TWENTY IDENTICAL REVERSAL REQUESTS
    // ========================================================

    {

        const fixture =
            await createFixture(
                'identical-reversals'
            );

        const request = uuid();

        const results = await Promise.allSettled(

            Array.from(

                { length: 20 },

                () => reverse(

                    fixture,

                    request,

                    fixture.originalMovement

                )

            )

        );

        assert.equal(

            results.filter(

                r => r.status === 'fulfilled'

            ).length,

            20

        );

        const replies =
            results.map(r => r.value);

        const originals = replies.filter(

            r => r.replayed === false

        );

        assert.equal(
            originals.length,
            1
        );

        assert.equal(

            new Set(

                replies.map(r => r.reversalId)

            ).size,

            1

        );

        await assertRequest(

            fixture,

            request,

            'stock_reversal',

            originals[0].reversalId

        );

        assert.equal(

            await stockTotal(

                fixture,

                fixture.itemB

            ),

            0

        );

        say(

            '20 identical reversal requests produced one committed reversal'

        );

    }


    // ========================================================
    // TEST 07: CROSS-OPERATION COLLISION MATRIX
    // ========================================================

    const isolationLevels = [

        'READ COMMITTED',

        'REPEATABLE READ',

        'SERIALIZABLE'

    ];

    const operationTypes = [

        'stock_movement',

        'stock_transfer',

        'stock_reversal'

    ];

    for (const isolation of isolationLevels) {

        for (const firstType of operationTypes) {

            for (const secondType of operationTypes) {

                if (firstType === secondType) {
                    continue;
                }

                await collisionRace(

                    isolation,

                    firstType,

                    secondType

                );

            }

        }

    }

    say(

        'All 18 cross-operation isolation scenarios passed'

    );


    // ========================================================
    // TEST 08: CROSS-WORKSPACE CONCURRENT REQUESTS
    // ========================================================

    {

        const a = await createFixture(
            'cross-workspace-a'
        );

        const b = await createFixture(
            'cross-workspace-b'
        );

        const request = uuid();

        const [first, second] =

            await Promise.all([

                post(a, request, 20),

                post(b, request, 30)

            ]);

        assert.equal(
            first.replayed,
            false
        );

        assert.equal(
            second.replayed,
            false
        );

        assert.notEqual(

            first.movementId,

            second.movementId

        );

        await assertRequest(

            a,

            request,

            'stock_movement',

            first.movementId

        );

        await assertRequest(

            b,

            request,

            'stock_movement',

            second.movementId

        );

        assert.equal(

            await stockTotal(a, a.itemA),

            1020

        );

        assert.equal(

            await stockTotal(b, b.itemA),

            1030

        );

        say(

            'Identical requests in independent workspaces both committed'

        );

    }


    // ========================================================
    // TEST 09: CONCURRENT ROLLBACK AND RETRY
    // ========================================================

    {

        const fixture =
            await createFixture(
                'rollback-retry'
            );

        const request = uuid();

        const a = await pool.connect();
        const b = await pool.connect();

        let pending;

        try {

            await a.query('BEGIN');

            const first = await post(

                fixture,

                request,

                50,

                'received',

                a

            );

            pending = transfer(

                fixture,

                request,

                25,

                b

            ).then(

                result => ({ result }),

                error => ({ error })

            );

            await assertBlocking(

                b.processID,

                a.processID

            );

            await a.query('ROLLBACK');

            const second = await pending;

            assert.ok(

                !second.error,

                second.error?.message

            );

            assert.equal(

                second.result.replayed,

                false

            );

            await assertRequest(

                fixture,

                request,

                'stock_transfer',

                second.result.transferId

            );

            assert.equal(

                await stockTotal(
                    fixture,
                    fixture.itemA
                ),

                1000

            );

            assert.equal(

                await stockTotal(
                    fixture,
                    fixture.itemB
                ),

                1000

            );

            const abandoned = (

                await q(

                    `SELECT count(*)::int AS n

                     FROM public.inventory_request_registry

                     WHERE workspace_id=$1
                       AND operation_id=$2`,

                    [
                        fixture.workspace,
                        first.movementId
                    ]

                )

            ).rows[0];

            assert.equal(
                abandoned.n,
                0
            );

            say(

                'Concurrent retry succeeded after rollback without orphaned identity'

            );

        } finally {

            await a.query('ROLLBACK')
                .catch(() => {});

            if (pending) {
                await pending;
            }

            a.release();
            b.release();

        }

    }


    // ========================================================
    // TEST 10: DIRECT INSERTION PROTECTION
    // ========================================================

    {

        const fixture = fixtures[0];

        const before = await snapshot(
            fixture.workspace
        );

        await expectError(

            q(

                `INSERT INTO public.inventory_request_registry(
                    workspace_id,
                    request_id,
                    operation_type,
                    operation_id,
                    created_at
                 )
                 VALUES(
                    $1,$2,'stock_movement',$3,
                    clock_timestamp()
                 )`,

                [
                    fixture.workspace,
                    uuid(),
                    uuid()
                ]

            ),

            '55000'

        );

        assert.deepEqual(

            await snapshot(fixture.workspace),

            before

        );

        say(

            'Direct registry insertion rejected without changing history'

        );

    }


    // ========================================================
    // TEST 11: COMMITTED REGISTRY IMMUTABILITY
    // ========================================================

    {

        const fixture = fixtures[0];

        const before = await snapshot(
            fixture.workspace
        );

        await expectError(

            q(

                `UPDATE public.inventory_request_registry

                 SET created_at=clock_timestamp()

                 WHERE workspace_id=$1`,

                [fixture.workspace]

            ),

            '55000'

        );

        await expectError(

            q(

                `DELETE FROM public.inventory_request_registry

                 WHERE workspace_id=$1`,

                [fixture.workspace]

            ),

            '55000'

        );

        assert.deepEqual(

            await snapshot(fixture.workspace),

            before

        );

        say(

            'Committed request registry history cannot be updated or deleted'

        );

    }


    // ========================================================
    // TEST 12: GLOBAL REQUEST REGISTRY RECONCILIATION
    // ========================================================

    const reconciliation =
        await globalReconciliation();

    assert.equal(

        reconciliation.registry,

        reconciliation.transactions

    );

    assert.equal(

        reconciliation.discrepancies,

        0

    );

    assert.equal(

        reconciliation.duplicate_requests,

        0

    );

    assert.equal(

        reconciliation.registry -
            originalRegistryCount,

        reconciliation.transactions -
            originalTransactionCount

    );

    say(

        'All registry identities reconcile with exact transaction records'

    );


    // ========================================================
    // TEST 13: STOCK LEDGER RECONCILIATION
    // ========================================================

    const workspaceIds = fixtures.map(

        f => f.workspace

    );

    const ledger = (

        await q(

            `SELECT count(*)::int AS discrepancies

             FROM public.inventory_stock_balances b

             WHERE b.workspace_id=ANY($1::uuid[])

               AND b.quantity IS DISTINCT FROM (

                    SELECT coalesce(
                        sum(m.quantity_change),
                        0
                    )

                    FROM public.inventory_stock_movements m

                    WHERE m.workspace_id=b.workspace_id
                      AND m.balance_id=b.id

               )`,

            [workspaceIds]

        )

    ).rows[0];

    assert.equal(

        ledger.discrepancies,

        0

    );

    say(

        'All QA stock balances reconcile with their movement ledgers'

    );


    // ========================================================
    // TEST 14: TRANSFER CONSERVATION
    // ========================================================

    const transferCheck = (

        await q(

            `SELECT count(*)::int AS discrepancies

             FROM public.inventory_stock_transfers t

             JOIN public.inventory_stock_movements o
               ON o.workspace_id=t.workspace_id
              AND o.id=t.outgoing_movement_id

             JOIN public.inventory_stock_movements i
               ON i.workspace_id=t.workspace_id
              AND i.id=t.incoming_movement_id

             WHERE t.workspace_id=ANY($1::uuid[])

               AND (

                    o.quantity_change <> -t.quantity

                    OR i.quantity_change <> t.quantity

                    OR o.quantity_change +
                       i.quantity_change <> 0

               )`,

            [workspaceIds]

        )

    ).rows[0];

    assert.equal(

        transferCheck.discrepancies,

        0

    );

    say(

        'All QA transfers conserve inventory quantities'

    );


    // ========================================================
    // TEST 15: ORDINARY REVERSAL RECONCILIATION
    // ========================================================

    const reversalCheck = (

        await q(

            `SELECT count(*)::int AS discrepancies

             FROM public.inventory_stock_reversals r

             JOIN public.inventory_stock_movements original
               ON original.workspace_id=r.workspace_id
              AND original.id=r.original_movement_id

             JOIN public.inventory_stock_movements corrective
               ON corrective.workspace_id=r.workspace_id
              AND corrective.id=r.reversal_movement_id

             WHERE r.workspace_id=ANY($1::uuid[])

               AND original.quantity_change +
                   corrective.quantity_change <> 0`,

            [workspaceIds]

        )

    ).rows[0];

    assert.equal(

        reversalCheck.discrepancies,

        0

    );

    say(

        'All QA ordinary reversal quantities reconcile'

    );


    // ========================================================
    // TEST 16: INTERNAL MOVEMENT RELATIONSHIPS
    // ========================================================

    const movementLinks = (

        await q(

            `WITH links AS (

                SELECT
                    workspace_id,
                    outgoing_movement_id AS movement_id
                FROM public.inventory_stock_transfers

                UNION ALL

                SELECT
                    workspace_id,
                    incoming_movement_id
                FROM public.inventory_stock_transfers

                UNION ALL

                SELECT
                    workspace_id,
                    reversal_movement_id
                FROM public.inventory_stock_reversals
                WHERE reversal_movement_id IS NOT NULL

                UNION ALL

                SELECT
                    workspace_id,
                    reversal_outgoing_movement_id
                FROM public.inventory_stock_reversals
                WHERE reversal_outgoing_movement_id
                    IS NOT NULL

                UNION ALL

                SELECT
                    workspace_id,
                    reversal_incoming_movement_id
                FROM public.inventory_stock_reversals
                WHERE reversal_incoming_movement_id
                    IS NOT NULL

             )

             SELECT count(*)::int AS discrepancies

             FROM public.inventory_stock_movements m

             WHERE m.workspace_id=ANY($1::uuid[])

               AND m.kind IN (

                    'transfer_out',

                    'transfer_in',

                    'reversal_out',

                    'reversal_in'

               )

               AND (

                    SELECT count(*)

                    FROM links l

                    WHERE l.workspace_id=m.workspace_id
                      AND l.movement_id=m.id

               ) <> 1`,

            [workspaceIds]

        )

    ).rows[0];

    assert.equal(

        movementLinks.discrepancies,

        0

    );

    say(

        'No orphaned or multiply linked QA internal movements'

    );


    // ========================================================
    // TEST 17: NEGATIVE STOCK PROTECTION
    // ========================================================

    const negativeBalances = (

        await q(

            `SELECT count(*)::int AS n

             FROM public.inventory_stock_balances

             WHERE workspace_id=ANY($1::uuid[])
               AND quantity<0`,

            [workspaceIds]

        )

    ).rows[0].n;

    assert.equal(
        negativeBalances,
        0
    );

    say(
        'No negative QA stock balances'
    );


    // ========================================================
    // TEST 18: AUTHORIZATION CLEANUP
    // ========================================================

    const gates = (

        await q(

            `SELECT

                (SELECT count(*)::int
                 FROM public.inventory_post_authorizations)
                    AS stock_gates,

                (SELECT count(*)::int
                 FROM public.inventory_operation_authorizations)
                    AS operation_gates,

                (SELECT count(*)::int
                 FROM public.inventory_initialization_authorizations)
                    AS initialization_gates

                ${migration020 ? `

                    ,

                    (SELECT count(*)::int
                     FROM public.inventory_registration_authorizations)
                        AS registration_gates

                ` : ''}`

        )

    ).rows[0];

    assert.deepEqual(gates, {

        stock_gates: 0,

        operation_gates: 0,

        initialization_gates: 0,

        ...(migration020 ? {
            registration_gates: 0
        } : {})

    });

    say(

        'All transaction authorization tables are empty'

    );


    // ========================================================
    // SECTION 8: FINAL CONCURRENCY RESULTS
    // ========================================================

    const totals = (

        await q(

            `SELECT

                (SELECT count(*)::int
                 FROM public.inventory_stock_movements
                 WHERE workspace_id=ANY($1::uuid[]))
                    AS movements,

                (SELECT count(*)::int
                 FROM public.inventory_stock_transfers
                 WHERE workspace_id=ANY($1::uuid[]))
                    AS transfers,

                (SELECT count(*)::int
                 FROM public.inventory_stock_reversals
                 WHERE workspace_id=ANY($1::uuid[]))
                    AS reversals,

                (SELECT count(*)::int
                 FROM public.inventory_request_registry
                 WHERE workspace_id=ANY($1::uuid[]))
                    AS registry,

                (SELECT count(*)::int
                 FROM public.inventory_stock_balances
                 WHERE workspace_id=ANY($1::uuid[]))
                    AS balances

                ${migration020 ? `

                    ,

                    (SELECT count(*)::int
                     FROM public.inventory_item_registrations
                     WHERE workspace_id=ANY($1::uuid[]))
                        AS registrations,

                    (SELECT count(*)::int
                     FROM public.opossum_audit_log
                     WHERE workspace_id=ANY($1::uuid[])
                       AND action='inventory.item.registered')
                        AS registration_audits,

                    (SELECT count(*)::int
                     FROM public.inventory_request_registry
                     WHERE workspace_id=ANY($1::uuid[])
                       AND operation_type='item_registration')
                        AS registration_requests

                ` : ''}`,

            [workspaceIds]

        )

    ).rows[0];

    assert.equal(

        totals.registry,

        totals.movements +

        totals.transfers +

        totals.reversals +

        (totals.registrations ?? 0)

    );

    if (migration020) {

        assert.equal(

            totals.registrations,

            fixtures.length * 2

        );

        assert.equal(

            totals.registration_audits,

            totals.registrations

        );

        assert.equal(

            totals.registration_requests,

            totals.registrations

        );

        const referenceCheck = (

            await q(`

                SELECT

                    count(*)::int AS discrepancies

                FROM public.inventory_reference_sequences

                WHERE workspace_id=ANY($1::uuid[])

                  AND last_number <> 2

            `, [workspaceIds])

        ).rows[0];

        assert.equal(
            referenceCheck.discrepancies,
            0
        );

        const counterCount = (

            await q(`

                SELECT count(*)::int AS n

                FROM public.inventory_reference_sequences

                WHERE workspace_id=ANY($1::uuid[])

            `, [workspaceIds])

        ).rows[0].n;

        assert.equal(
            counterCount,
            fixtures.length
        );

        say('All controlled registrations and reference counters reconcile');

    }

    assert.equal(

        reconciliation.registry -

        originalRegistryCount,

        totals.registry

    );

    console.log('');
    console.log('==========================================');
    console.log('MIGRATION 019 CONCURRENCY RESULTS');
    console.log('==========================================');

    console.log('QA workspaces:', fixtures.length);

    console.log(
        'Historical registry identities:',
        originalRegistryCount
    );

    console.log(
        'New registry identities:',
        totals.registry
    );

    console.log(
        'Total global registry identities:',
        reconciliation.registry
    );

    console.log(totals);

    console.log(
        'Registry discrepancies:',
        reconciliation.discrepancies
    );

    console.log(
        'Duplicate requests:',
        reconciliation.duplicate_requests
    );

    console.log(
        'Ledger discrepancies:',
        ledger.discrepancies
    );

    console.log(
        'Transfer discrepancies:',
        transferCheck.discrepancies
    );

    console.log(
        'Reversal discrepancies:',
        reversalCheck.discrepancies
    );

    console.log(
        'Internal movement discrepancies:',
        movementLinks.discrepancies
    );

    console.log(
        'Negative balances:',
        negativeBalances
    );

    console.log(gates);

    console.log('==========================================');

    say(

        'All Migration 019 concurrency tests completed'

    );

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

    // ========================================================
    // SECTION 9: SECURE QA CLEANUP
    // ========================================================

    try {

        if (verified) {

            await q(

                `UPDATE public.user_sessions

                 SET revoked_at=clock_timestamp()

                 WHERE user_id=$1`,

                [owner]

            );

            await q(

                `UPDATE public.users

                 SET status='disabled'

                 WHERE id=$1`,

                [owner]

            );

            console.log(

                'QA sessions revoked and user disabled.'

            );

            console.log(

                'Immutable transaction and registry history retained.'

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