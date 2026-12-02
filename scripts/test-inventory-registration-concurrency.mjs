// ============================================================
// OPOSSUM CORE
// Optimized Processes & Smart Management
//
// Migration 020 - Inventory Registration Concurrency
//
// ISOLATED MIGRATION TEST DATABASE ONLY
//
// Successful QA transactions remain as historical records.
// QA sessions are revoked and QA users disabled after testing.
// ============================================================

import pg from "pg";
import nextEnv from "@next/env";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";

const { Pool } = pg;

nextEnv.loadEnvConfig(process.cwd(), true);


// ============================================================
// SECTION 01: DATABASE CONFIGURATION
// ============================================================

const SOURCE_DATABASE = "opossum_dev";

const TEST_DATABASE = "opossum_dev_migration_test";

const RUN_ID = randomUUID();

const RUN_TAG = `inv020-concurrency-${RUN_ID}`;

const CONCURRENCY = 20;

const qaUsers = [];

const qaWorkspaces = [];

let passed = 0;

let failed = 0;

let retryCount = 0;


if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is not configured.");
}


const databaseUrl = new URL(process.env.DATABASE_URL);


if (
    databaseUrl.hostname !== "127.0.0.1" ||
    databaseUrl.port !== "5432" ||
    databaseUrl.pathname !== `/${SOURCE_DATABASE}`
) {
    throw new Error(
        "DATABASE SAFETY CHECK FAILED: Unexpected source database."
    );
}


databaseUrl.pathname = `/${TEST_DATABASE}`;


const pool = new Pool({

    connectionString: databaseUrl.toString(),

    max: 24,

    connectionTimeoutMillis: 15000,

    idleTimeoutMillis: 30000,

    application_name: "opossum-inventory-registration-qa"

});


// ============================================================
// SECTION 02: GENERAL HELPERS
// ============================================================

function section(name) {

    console.log("");

    console.log("==================================================");

    console.log(name);

    console.log("==================================================");

}


function pass(message) {

    passed++;

    console.log(`PASS: ${message}`);

}


function sleep(milliseconds) {

    return new Promise(
        resolve => setTimeout(resolve, milliseconds)
    );

}


async function query(sql, parameters = []) {

    return pool.query(sql, parameters);

}


async function scalar(sql, parameters = []) {

    const result = await query(sql, parameters);

    assert.equal(result.rows.length, 1);

    return Object.values(result.rows[0])[0];

}


function numeric(value) {

    const result = Number(value);

    assert.ok(
        Number.isFinite(result),
        `Unexpected numeric value: ${value}`
    );

    return result;

}


function referenceNumber(reference) {

    assert.match(reference, /^INV-[0-9]+$/);

    return BigInt(reference.substring(4));

}


function isRetryable(error) {

    return (
        error.code === "40001" ||
        error.code === "40P01"
    );

}


// ============================================================
// SECTION 03: TRANSACTION EXECUTION
// ============================================================

async function transaction(

    operation,

    isolation = "READ COMMITTED",

    maximumAttempts = 8

) {

    const supportedIsolation = [

        "READ COMMITTED",

        "REPEATABLE READ",

        "SERIALIZABLE"

    ];


    assert.ok(
        supportedIsolation.includes(isolation)
    );


    for (
        let attempt = 1;
        attempt <= maximumAttempts;
        attempt++
    ) {

        const client = await pool.connect();

        let shouldRetry = false;

        try {

            await client.query(
                `BEGIN ISOLATION LEVEL ${isolation}`
            );

            await client.query(
                "SET LOCAL lock_timeout = '30s'"
            );

            await client.query(
                "SET LOCAL statement_timeout = '90s'"
            );

            await client.query(
                "SET CONSTRAINTS ALL DEFERRED"
            );


            const result = await operation(client);


            await client.query("COMMIT");


            return result;

        } catch (error) {

            await client.query("ROLLBACK").catch(() => {});


            if (
                isRetryable(error) &&
                attempt < maximumAttempts
            ) {

                retryCount++;

                shouldRetry = true;

            } else {

                throw error;

            }

        } finally {

            client.release();

        }


        if (shouldRetry) {

            await sleep(
                Math.min(attempt * 25, 200)
                + Math.floor(Math.random() * 50)
            );

        }

    }


    throw new Error("Transaction retry limit exceeded.");

}


// ============================================================
// SECTION 04: DATABASE SAFETY VALIDATION
// ============================================================

async function verifyDatabase() {

    section("TEST 01 - DATABASE SAFETY");


    const result = await query(`

        SELECT

            current_database() AS database_name,

            host(inet_server_addr()) AS server_address,

            inet_server_port() AS server_port

    `);


    const identity = result.rows[0];


    console.log(
        "Connected database:",
        identity.database_name
    );

    console.log(
        "Connected server:",
        identity.server_address
    );

    console.log(
        "Connected port:",
        identity.server_port
    );


    assert.equal(
        identity.database_name,
        TEST_DATABASE
    );

    assert.equal(
        identity.server_address,
        "127.0.0.1"
    );

    assert.equal(
        Number(identity.server_port),
        5432
    );


    const migration = await scalar(`

        SELECT count(*)

        FROM public.schema_migrations

        WHERE version = '020'

    `);


    assert.equal(Number(migration), 1);


    const tables = await scalar(`

        SELECT count(*)

        FROM information_schema.tables

        WHERE table_schema = 'public'

          AND table_name IN (

              'inventory_reference_sequences',

              'inventory_item_registrations',

              'inventory_registration_authorizations'

          )

    `);


    assert.equal(Number(tables), 3);


    pass("Isolated database and Migration 020 verified.");

}


// ============================================================
// SECTION 05: GLOBAL REQUEST REGISTRY RECONCILIATION
// ============================================================

async function reconcileRegistry() {

    const discrepancies = await scalar(`

        WITH operations AS (

            SELECT

                workspace_id,

                request_id,

                'stock_movement'::text AS operation_type,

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


            UNION ALL


            SELECT

                workspace_id,

                request_id,

                'item_registration'::text,

                id,

                created_at

            FROM public.inventory_item_registrations

        )

        SELECT count(*)

        FROM operations o

        FULL OUTER JOIN public.inventory_request_registry r

          ON r.workspace_id = o.workspace_id

         AND r.request_id = o.request_id

        WHERE o.request_id IS NULL

           OR r.request_id IS NULL

           OR o.operation_type

              IS DISTINCT FROM r.operation_type

           OR o.operation_id

              IS DISTINCT FROM r.operation_id

           OR o.created_at

              IS DISTINCT FROM r.created_at

    `);


    assert.equal(Number(discrepancies), 0);

}


// ============================================================
// SECTION 06: HISTORICAL ITEM SNAPSHOT
// ============================================================

async function captureHistoricalItems() {

    const result = await query(`

        SELECT

            record_id,

            workspace_id,

            reference_number,

            md5(to_jsonb(i)::text) AS row_hash

        FROM public.inventory_items i

        ORDER BY record_id

    `);


    return result.rows;

}


async function verifyHistoricalItems(originalItems) {

    for (const original of originalItems) {

        const result = await query(`

            SELECT

                record_id,

                workspace_id,

                reference_number,

                md5(to_jsonb(i)::text) AS row_hash

            FROM public.inventory_items i

            WHERE record_id = $1

        `, [original.record_id]);


        assert.equal(result.rows.length, 1);

        assert.deepEqual(
            result.rows[0],
            original
        );

    }

}


// ============================================================
// SECTION 07: CREATE AUTHORIZED QA WORKSPACE
// ============================================================

async function createWorkspace(label) {

    const workspaceId = randomUUID();

    const userId = randomUUID();

    const sessionId = randomUUID();

    const destinationLocation = randomUUID();


    const fixture = await transaction(async client => {


        await client.query(`

            INSERT INTO public.users (

                id,

                email,

                display_name

            )

            VALUES ($1, $2, $3)

        `, [

            userId,

            `${userId}@example.invalid`,

            `Inventory 020 QA ${label}`

        ]);


        await client.query(`

            INSERT INTO public.workspaces (

                id,

                name,

                slug

            )

            VALUES ($1, $2, $3)

        `, [

            workspaceId,

            `Inventory 020 Concurrency ${label}`,

            `${RUN_TAG}-${workspaceId}`

        ]);


        await client.query(`

            INSERT INTO public.workspace_members (

                workspace_id,

                user_id,

                role

            )

            VALUES ($1, $2, 'owner')

        `, [

            workspaceId,

            userId

        ]);


        await client.query(`

            INSERT INTO public.user_sessions (

                id,

                user_id,

                token_hash,

                expires_at

            )

            VALUES (

                $1::uuid,

                $2::uuid,

                md5($1::uuid::text) || md5($1::uuid::text),

                clock_timestamp() + interval '4 hours'

            )

        `, [

            sessionId,

            userId

        ]);


        await client.query(`

            SELECT public.initialize_inventory_workspace(

                $1,

                $2,

                $3

            )

        `, [

            workspaceId,

            userId,

            sessionId

        ]);


        const category = await client.query(`

            SELECT id

            FROM public.inventory_categories

            WHERE workspace_id = $1

              AND name = 'Hardware'

        `, [workspaceId]);


        const unit = await client.query(`

            SELECT id

            FROM public.inventory_units

            WHERE workspace_id = $1

              AND code = 'each'

        `, [workspaceId]);


        const location = await client.query(`

            SELECT

                l.id,

                l.warehouse_id

            FROM public.inventory_locations l

            JOIN public.inventory_warehouses w

              ON w.workspace_id = l.workspace_id

             AND w.id = l.warehouse_id

            WHERE l.workspace_id = $1

              AND l.code = 'GENERAL'

              AND w.code = 'MAIN'

        `, [workspaceId]);


        const profile = await client.query(`

            SELECT

                p.record_id AS profile_id,

                v.category_id,

                v.output_unit_id

            FROM public.inventory_material_profiles p

            JOIN public.inventory_material_profile_versions v

              ON v.workspace_id = p.workspace_id

             AND v.profile_id = p.record_id

            WHERE p.workspace_id = $1

              AND p.template_key = 'rough-lumber'

              AND v.version_number = 1

        `, [workspaceId]);


        assert.equal(category.rows.length, 1);

        assert.equal(unit.rows.length, 1);

        assert.equal(location.rows.length, 1);

        assert.equal(profile.rows.length, 1);


        await client.query(`

            INSERT INTO public.inventory_locations (

                id,

                workspace_id,

                warehouse_id,

                code,

                name

            )

            VALUES (

                $1,

                $2,

                $3,

                'SECONDARY',

                'Secondary Storage'

            )

        `, [

            destinationLocation,

            workspaceId,

            location.rows[0].warehouse_id

        ]);


        return {

            label,

            workspaceId,

            userId,

            sessionId,

            categoryId: category.rows[0].id,

            unitId: unit.rows[0].id,

            sourceLocation: location.rows[0].id,

            destinationLocation,

            profileId: profile.rows[0].profile_id,

            lumberCategory: profile.rows[0].category_id,

            lumberUnit: profile.rows[0].output_unit_id

        };

    });


    qaUsers.push(userId);

    qaWorkspaces.push(workspaceId);


    console.log(
        `QA workspace created: ${label}`
    );


    return fixture;

}


// ============================================================
// SECTION 08: REGISTRATION PAYLOAD HELPERS
// ============================================================

function manualPayload(

    fixture,

    label,

    quantity = 100,

    additional = {}

) {

    return {

        name: `QA ${label}`,

        sku: `QA-${label}`,

        categoryId: fixture.categoryId,

        unitId: fixture.unitId,

        registrationMode: "manual",

        openingQuantity: quantity,

        openingLocationId: fixture.sourceLocation,

        ...additional

    };

}


function deferredPayload(fixture, label) {

    return {

        name: `QA ${label}`,

        sku: `QA-${label}`,

        categoryId: fixture.categoryId,

        unitId: fixture.unitId,

        registrationMode: "deferred"

    };

}


function calculatedPayload(fixture, label) {

    return {

        name: `QA ${label}`,

        sku: `QA-${label}`,

        categoryId: fixture.lumberCategory,

        unitId: fixture.lumberUnit,

        registrationMode: "calculated",

        profileId: fixture.profileId,

        profileVersion: 1,

        dimensions: {

            A: 2,

            B: 8,

            C: 10

        },

        pieces: 5,

        openingLocationId: fixture.sourceLocation

    };

}


// ============================================================
// SECTION 09: INVENTORY OPERATION HELPERS
// ============================================================

async function registerWithClient(

    client,

    fixture,

    requestId,

    payload

) {

    const result = await client.query(`

        SELECT public.register_inventory_item(

            $1,

            $2,

            $3,

            $4,

            $5::jsonb

        ) AS result

    `, [

        fixture.workspaceId,

        fixture.userId,

        fixture.sessionId,

        requestId,

        JSON.stringify(payload)

    ]);


    return result.rows[0].result;

}


async function register(

    fixture,

    requestId,

    payload,

    isolation = "READ COMMITTED"

) {

    return transaction(

        client => registerWithClient(

            client,

            fixture,

            requestId,

            payload

        ),

        isolation

    );

}


async function postStock(

    client,

    fixture,

    requestId,

    itemId,

    quantity = 10

) {

    const result = await client.query(`

        SELECT public.post_inventory_stock(

            $1,

            $2,

            $3,

            $4,

            $5,

            $6,

            NULL::uuid,

            'received',

            $7,

            'Inventory 020 concurrency QA'

        ) AS result

    `, [

        fixture.workspaceId,

        fixture.userId,

        fixture.sessionId,

        requestId,

        itemId,

        fixture.sourceLocation,

        quantity

    ]);


    return result.rows[0].result;

}


async function transferStock(

    client,

    fixture,

    requestId,

    itemId

) {

    const result = await client.query(`

        SELECT public.transfer_inventory_stock(

            $1,

            $2,

            $3,

            $4,

            $5,

            $6,

            $7,

            NULL::uuid,

            5,

            'Inventory 020 concurrency QA'

        ) AS result

    `, [

        fixture.workspaceId,

        fixture.userId,

        fixture.sessionId,

        requestId,

        itemId,

        fixture.sourceLocation,

        fixture.destinationLocation

    ]);


    return result.rows[0].result;

}


async function reverseStock(

    client,

    fixture,

    requestId,

    movementId

) {

    const result = await client.query(`

        SELECT public.reverse_inventory_stock(

            $1,

            $2,

            $3,

            $4,

            $5,

            NULL::uuid,

            'Inventory 020 concurrency QA'

        ) AS result

    `, [

        fixture.workspaceId,

        fixture.userId,

        fixture.sessionId,

        requestId,

        movementId

    ]);


    return result.rows[0].result;

}


// ============================================================
// SECTION 10: WORKSPACE STATE SNAPSHOT
// ============================================================

async function workspaceState(fixture) {

    const result = await query(`

        SELECT

            (
                SELECT count(*)

                FROM public.inventory_items

                WHERE workspace_id = $1

            ) AS items,


            (
                SELECT count(*)

                FROM public.inventory_item_registrations

                WHERE workspace_id = $1

            ) AS registrations,


            (
                SELECT count(*)

                FROM public.inventory_stock_movements

                WHERE workspace_id = $1

            ) AS movements,


            (
                SELECT count(*)

                FROM public.inventory_stock_balances

                WHERE workspace_id = $1

            ) AS balances,


            (
                SELECT count(*)

                FROM public.inventory_lots

                WHERE workspace_id = $1

            ) AS lots,


            (
                SELECT count(*)

                FROM public.inventory_request_registry

                WHERE workspace_id = $1

            ) AS registry,


            (
                SELECT count(*)

                FROM public.opossum_audit_log

                WHERE workspace_id = $1

                  AND action = 'inventory.item.registered'

            ) AS audits,


            (
                SELECT coalesce(max(last_number), 0)

                FROM public.inventory_reference_sequences

                WHERE workspace_id = $1

            ) AS reference_counter

    `, [fixture.workspaceId]);


    return result.rows[0];

}


// ============================================================
// SECTION 11: EXPECTED ERROR HELPER
// ============================================================

async function expectError(operation, expectedCode) {

    let captured;


    try {

        await operation();

    } catch (error) {

        captured = error;

    }


    assert.ok(
        captured,
        `Expected SQLSTATE ${expectedCode}, but operation succeeded.`
    );


    assert.equal(

        captured.code,

        expectedCode,

        `Unexpected database error: ${captured.message}`

    );


    return captured;

}


// ============================================================
// SECTION 12: IDENTICAL CONCURRENT REQUESTS
// ============================================================

async function testIdenticalRegistrations(fixture) {

    section("TEST 03 - IDENTICAL CONCURRENT REGISTRATIONS");


    const requestId = randomUUID();

    const payload = manualPayload(

        fixture,

        "IDENTICAL-REQUEST",

        100,

        {

            lotCode: "QA-IDENTICAL-LOT"

        }

    );


    const results = await Promise.allSettled(

        Array.from(

            { length: CONCURRENCY },

            () => register(

                fixture,

                requestId,

                payload

            )

        )

    );


    const rejected = results.filter(
        result => result.status === "rejected"
    );


    assert.equal(

        rejected.length,

        0,

        rejected.map(
            result => result.reason.message
        ).join("\n")

    );


    const values = results.map(
        result => result.value
    );


    assert.equal(

        values.filter(
            result => result.replayed === false
        ).length,

        1

    );


    assert.equal(

        values.filter(
            result => result.replayed === true
        ).length,

        CONCURRENCY - 1

    );


    assert.equal(

        new Set(
            values.map(result => result.itemId)
        ).size,

        1

    );


    assert.equal(

        new Set(
            values.map(result => result.referenceNumber)
        ).size,

        1

    );


    const state = await workspaceState(fixture);


    assert.equal(numeric(state.items), 1);

    assert.equal(numeric(state.registrations), 1);

    assert.equal(numeric(state.movements), 1);

    assert.equal(numeric(state.balances), 1);

    assert.equal(numeric(state.lots), 1);

    assert.equal(numeric(state.registry), 2);

    assert.equal(numeric(state.audits), 1);

    assert.equal(numeric(state.reference_counter), 1);


    pass("20 identical requests produced one item and 19 replays.");

    pass("Opening stock, lot and audit created exactly once.");

}


// ============================================================
// SECTION 13: INDEPENDENT CONCURRENT REGISTRATIONS
// ============================================================

async function testIndependentRegistrations(fixture) {

    section("TEST 04 - INDEPENDENT CONCURRENT REGISTRATIONS");


    const before = await workspaceState(fixture);


    const results = await Promise.all(

        Array.from(

            { length: CONCURRENCY },

            (_, index) => register(

                fixture,

                randomUUID(),

                deferredPayload(
                    fixture,
                    `INDEPENDENT-${index + 1}`
                )

            )

        )

    );


    assert.equal(

        new Set(
            results.map(result => result.itemId)
        ).size,

        CONCURRENCY

    );


    assert.equal(

        new Set(
            results.map(result => result.referenceNumber)
        ).size,

        CONCURRENCY

    );


    const references = results.map(

        result => referenceNumber(
            result.referenceNumber
        )

    ).sort(

        (a, b) => a < b ? -1 : a > b ? 1 : 0

    );


    const initial = BigInt(
        before.reference_counter
    );


    for (
        let index = 0;
        index < CONCURRENCY;
        index++
    ) {

        assert.equal(

            references[index],

            initial + BigInt(index + 1)

        );

    }


    const after = await workspaceState(fixture);


    assert.equal(

        numeric(after.items) - numeric(before.items),

        CONCURRENCY

    );


    assert.equal(

        numeric(after.registrations)
        - numeric(before.registrations),

        CONCURRENCY

    );


    assert.equal(

        numeric(after.movements),

        numeric(before.movements)

    );


    pass("20 independent items received unique consecutive references.");

    pass("Deferred registrations created no stock movements.");

}


// ============================================================
// SECTION 14: CONCURRENT CALCULATED REGISTRATIONS
// ============================================================

async function testCalculatedRegistrations(fixture) {

    section("TEST 05 - CONCURRENT CALCULATED REGISTRATIONS");


    const results = await Promise.all(

        Array.from(

            { length: 10 },

            (_, index) => register(

                fixture,

                randomUUID(),

                calculatedPayload(

                    fixture,

                    `CALCULATED-${index + 1}`

                )

            )

        )

    );


    for (const result of results) {

        assert.equal(

            numeric(result.openingQuantity),

            66.666667

        );


        assert.equal(

            numeric(
                result.measurementSnapshot.calculatedTotal
            ),

            66.666667

        );


        assert.deepEqual(

            result.measurementSnapshot.dimensions,

            {

                A: 2,

                B: 8,

                C: 10

            }

        );


        assert.equal(
            result.measurementSnapshot.pieces,
            5
        );


        assert.ok(result.openingMovementId);

    }


    pass("10 calculated items produced correct measurement snapshots.");

    pass("Each calculated item received 66.666667 board feet.");

}


// ============================================================
// SECTION 15: CONCURRENT OPENING STOCK
// ============================================================

async function testOpeningStock(fixture) {

    section("TEST 06 - CONCURRENT OPENING STOCK");


    const results = await Promise.all(

        Array.from(

            { length: 10 },

            (_, index) => register(

                fixture,

                randomUUID(),

                manualPayload(

                    fixture,

                    `OPENING-${index + 1}`,

                    index + 1,

                    {

                        lotCode: `QA-LOT-${index + 1}`

                    }

                )

            )

        )

    );


    for (
        let index = 0;
        index < results.length;
        index++
    ) {

        const result = results[index];


        assert.equal(

            numeric(result.openingQuantity),

            index + 1

        );


        assert.ok(result.openingLotId);


        const quantity = await scalar(`

            SELECT quantity

            FROM public.inventory_stock_balances

            WHERE workspace_id = $1

              AND item_id = $2

              AND lot_id = $3

        `, [

            fixture.workspaceId,

            result.itemId,

            result.openingLotId

        ]);


        assert.equal(
            numeric(quantity),
            index + 1
        );

    }


    pass("10 concurrent opening receipts preserved exact quantities.");

    pass("All 10 opening lots were associated with the correct balances.");

}


// ============================================================
// SECTION 16: DUPLICATE SKU CONCURRENCY
// ============================================================

async function testDuplicateSku(fixture) {

    section("TEST 07 - CONCURRENT DUPLICATE SKUS");


    const before = await workspaceState(fixture);


    const results = await Promise.allSettled(

        Array.from(

            { length: 10 },

            (_, index) => register(

                fixture,

                randomUUID(),

                deferredPayload(

                    fixture,

                    "DUPLICATE-SKU"

                )

            )

        )

    );


    const successes = results.filter(
        result => result.status === "fulfilled"
    );


    const failures = results.filter(
        result => result.status === "rejected"
    );


    assert.equal(successes.length, 1);

    assert.equal(failures.length, 9);


    for (const failure of failures) {

        assert.equal(

            failure.reason.code,

            "23505",

            failure.reason.message

        );

    }


    const after = await workspaceState(fixture);


    assert.equal(

        numeric(after.items) - numeric(before.items),

        1

    );


    assert.equal(

        BigInt(after.reference_counter)
        - BigInt(before.reference_counter),

        1n

    );


    pass("Concurrent duplicate SKU requests produced one committed item.");

    pass("Rejected SKU registrations did not consume references.");

}


// ============================================================
// SECTION 17: CONFLICTING REQUEST PAYLOADS
// ============================================================

async function testConflictingPayloads(fixture) {

    section("TEST 08 - CONFLICTING REQUEST PAYLOADS");


    const requestId = randomUUID();


    const payloadA = deferredPayload(

        fixture,

        "CONFLICT-A"

    );


    const payloadB = deferredPayload(

        fixture,

        "CONFLICT-B"

    );


    const results = await Promise.allSettled([

        register(fixture, requestId, payloadA),

        register(fixture, requestId, payloadB)

    ]);


    assert.equal(

        results.filter(
            result => result.status === "fulfilled"
        ).length,

        1

    );


    const rejection = results.find(

        result => result.status === "rejected"

    );


    assert.equal(rejection.reason.code, "23505");


    const historyCount = await scalar(`

        SELECT count(*)

        FROM public.inventory_item_registrations

        WHERE workspace_id = $1

          AND request_id = $2

    `, [

        fixture.workspaceId,

        requestId

    ]);


    assert.equal(numeric(historyCount), 1);


    pass("Conflicting payloads produced exactly one committed registration.");

}


// ============================================================
// SECTION 18: CROSS-WORKSPACE ISOLATION
// ============================================================

async function testWorkspaceIsolation() {

    section("TEST 09 - CROSS-WORKSPACE ISOLATION");


    const fixtures = await Promise.all([

        createWorkspace("Isolation-A"),

        createWorkspace("Isolation-B")

    ]);


    const sharedRequest = randomUUID();


    const results = await Promise.all(

        fixtures.map(

            fixture => register(

                fixture,

                sharedRequest,

                manualPayload(

                    fixture,

                    "SHARED-WORKSPACE-REQUEST",

                    25

                )

            )

        )

    );


    for (const result of results) {

        assert.equal(

            result.referenceNumber,

            "INV-000001"

        );


        assert.equal(result.replayed, false);

    }


    assert.notEqual(

        results[0].itemId,

        results[1].itemId

    );


    pass("Identical request IDs were safely reused in independent workspaces.");

    pass("Each workspace independently allocated INV-000001.");

}


// ============================================================
// SECTION 19: TRANSACTION ROLLBACK AND RETRY
// ============================================================

async function testRollbackRecovery() {

    section("TEST 10 AND 11 - TRANSACTION ROLLBACK AND RETRY");


    const fixture = await createWorkspace(

        "Rollback-Recovery"

    );


    const requestId = randomUUID();


    const payload = manualPayload(

        fixture,

        "ROLLBACK-RECOVERY",

        75,

        {

            lotCode: "QA-ROLLBACK-LOT"

        }

    );


    const before = await workspaceState(fixture);


    const client = await pool.connect();


    let rolledBackResult;


    try {

        await client.query("BEGIN");


        rolledBackResult = await registerWithClient(

            client,

            fixture,

            requestId,

            payload

        );


        assert.equal(

            rolledBackResult.referenceNumber,

            "INV-000001"

        );


        await client.query("ROLLBACK");

    } finally {

        await client.query("ROLLBACK").catch(() => {});

        client.release();

    }


    const afterRollback = await workspaceState(fixture);


    assert.deepEqual(

        afterRollback,

        before

    );


    pass("Complete registration transaction rolled back without residual data.");


    const results = await Promise.all(

        Array.from(

            { length: 10 },

            () => register(

                fixture,

                requestId,

                payload

            )

        )

    );


    assert.equal(

        results.filter(
            result => result.replayed === false
        ).length,

        1

    );


    assert.equal(

        results.filter(
            result => result.replayed === true
        ).length,

        9

    );


    for (const result of results) {

        assert.equal(

            result.referenceNumber,

            "INV-000001"

        );


        assert.notEqual(

            result.itemId,

            rolledBackResult.itemId

        );

    }


    pass("Rolled-back request successfully recovered under concurrency.");

    pass("Reference allocation recovered without a gap.");

}


// ============================================================
// SECTION 20: CROSS-OPERATION COLLISION TESTING
// ============================================================

async function testOperationCollision(

    operationType,

    isolation,

    firstOperation

) {

    const fixture = await createWorkspace(

        `${operationType}-${isolation}-${firstOperation}`

    );


    const stockItem = await register(

        fixture,

        randomUUID(),

        manualPayload(

            fixture,

            "COLLISION-STOCK",

            100

        )

    );


    const requestId = randomUUID();


    const payload = deferredPayload(

        fixture,

        "COLLISION-REGISTRATION"

    );


    const registrationOperation = client =>

        registerWithClient(

            client,

            fixture,

            requestId,

            payload

        );


    const stockOperation = client => {

        if (operationType === "stock_movement") {

            return postStock(

                client,

                fixture,

                requestId,

                stockItem.itemId

            );

        }


        if (operationType === "stock_transfer") {

            return transferStock(

                client,

                fixture,

                requestId,

                stockItem.itemId

            );

        }


        if (operationType === "stock_reversal") {

            return reverseStock(

                client,

                fixture,

                requestId,

                stockItem.openingMovementId

            );

        }


        throw new Error(

            `Unknown operation: ${operationType}`

        );

    };


    const first = firstOperation === "registration"

        ? registrationOperation

        : stockOperation;


    const second = firstOperation === "registration"

        ? stockOperation

        : registrationOperation;


    const client = await pool.connect();


    let competingPromise;


    try {

        await client.query(

            `BEGIN ISOLATION LEVEL ${isolation}`

        );


        await client.query(

            "SET LOCAL lock_timeout = '30s'"

        );


        await first(client);


        competingPromise = transaction(

            second,

            isolation

        ).then(

            value => ({

                success: true,

                value

            }),

            error => ({

                success: false,

                error

            })

        );


        await sleep(100);


        await client.query("COMMIT");


        const competing = await competingPromise;


        assert.equal(

            competing.success,

            false,

            "Conflicting operation unexpectedly committed."

        );


        assert.equal(

            competing.error.code,

            "23505",

            competing.error.message

        );

    } catch (error) {

        await client.query("ROLLBACK").catch(() => {});


        if (competingPromise) {

            await competingPromise.catch(() => {});

        }


        throw error;

    } finally {

        client.release();

    }


    const result = await query(`

        SELECT

            operation_type,

            operation_id

        FROM public.inventory_request_registry

        WHERE workspace_id = $1

          AND request_id = $2

    `, [

        fixture.workspaceId,

        requestId

    ]);


    assert.equal(result.rows.length, 1);


    assert.equal(

        result.rows[0].operation_type,

        firstOperation === "registration"

            ? "item_registration"

            : operationType

    );


    pass(

        `${isolation}: ${firstOperation} won ${operationType} collision.`

    );

}


async function testAllOperationCollisions() {

    section("TEST 12-17 - CROSS-OPERATION COLLISIONS");


    const operations = [

        "stock_movement",

        "stock_transfer",

        "stock_reversal"

    ];


    const isolationLevels = [

        "READ COMMITTED",

        "REPEATABLE READ",

        "SERIALIZABLE"

    ];


    for (const isolation of isolationLevels) {

        for (const operation of operations) {

            await testOperationCollision(

                operation,

                isolation,

                "registration"

            );


            await testOperationCollision(

                operation,

                isolation,

                "stock"

            );

        }

    }


    pass("All 18 ordered cross-operation collision scenarios passed.");

}


// ============================================================
// SECTION 21: STRICT ISOLATION REGISTRATION TESTS
// ============================================================

async function testStrictIsolation() {

    section("ADDITIONAL STRICT ISOLATION TESTS");


    for (const isolation of [

        "REPEATABLE READ",

        "SERIALIZABLE"

    ]) {

        const fixture = await createWorkspace(

            `Strict-${isolation}`

        );


        const results = await Promise.all(

            Array.from(

                { length: 10 },

                (_, index) => register(

                    fixture,

                    randomUUID(),

                    deferredPayload(

                        fixture,

                        `STRICT-${index + 1}`

                    ),

                    isolation

                )

            )

        );


        const references = results.map(

            result => referenceNumber(

                result.referenceNumber

            )

        ).sort(

            (a, b) => a < b ? -1 : a > b ? 1 : 0

        );


        for (
            let index = 0;
            index < references.length;
            index++
        ) {

            assert.equal(

                references[index],

                BigInt(index + 1)

            );

        }


        pass(

            `${isolation}: 10 concurrent registrations preserved consecutive references.`

        );

    }

}


// ============================================================
// SECTION 22: AUTHORIZATION CHANGES
// ============================================================

async function testAuthorizationChanges() {

    section("TEST 18 - AUTHORIZATION CHANGES");


    const fixture = await createWorkspace(

        "Authorization-Changes"

    );


    await query(`

        UPDATE public.workspace_members

        SET role = 'viewer'

        WHERE workspace_id = $1

          AND user_id = $2

    `, [

        fixture.workspaceId,

        fixture.userId

    ]);


    await expectError(

        () => register(

            fixture,

            randomUUID(),

            deferredPayload(

                fixture,

                "UNAUTHORIZED-VIEWER"

            )

        ),

        "42501"

    );


    pass("Registration rejected after owner role changed to viewer.");


    await query(`

        UPDATE public.workspace_members

        SET role = 'owner'

        WHERE workspace_id = $1

          AND user_id = $2

    `, [

        fixture.workspaceId,

        fixture.userId

    ]);


    const result = await register(

        fixture,

        randomUUID(),

        deferredPayload(

            fixture,

            "AUTHORIZED-OWNER"

        )

    );


    assert.equal(

        result.referenceNumber,

        "INV-000001"

    );


    pass("Registration recovered after authorized role restoration.");


    await query(`

        UPDATE public.user_sessions

        SET revoked_at = clock_timestamp()

        WHERE id = $1

    `, [fixture.sessionId]);


    await expectError(

        () => register(

            fixture,

            randomUUID(),

            deferredPayload(

                fixture,

                "REVOKED-SESSION"

            )

        ),

        "28000"

    );


    pass("Registration rejected after session revocation.");

}


// ============================================================
// SECTION 23: STOCK LEDGER RECONCILIATION
// ============================================================

async function reconcileStockLedgers() {

    section("TEST 21 - STOCK LEDGER RECONCILIATION");


    const discrepancies = await scalar(`

        SELECT count(*)

        FROM public.inventory_stock_balances b

        WHERE b.workspace_id = ANY($1::uuid[])

          AND b.quantity IS DISTINCT FROM (

              SELECT coalesce(

                  sum(m.quantity_change),

                  0

              )

              FROM public.inventory_stock_movements m

              WHERE m.workspace_id = b.workspace_id

                AND m.balance_id = b.id

          )

    `, [qaWorkspaces]);


    assert.equal(numeric(discrepancies), 0);


    pass("All QA stock balances reconcile exactly with their ledgers.");

}


// ============================================================
// SECTION 24: REGISTRATION AND AUDIT RECONCILIATION
// ============================================================

async function reconcileRegistrationAudits() {

    section("TEST 22 - REGISTRATION AUDIT RECONCILIATION");


    const discrepancies = await scalar(`

        SELECT count(*)

        FROM public.inventory_item_registrations r

        WHERE r.workspace_id = ANY($1::uuid[])

          AND (

              SELECT count(*)

              FROM public.opossum_audit_log a

              WHERE a.workspace_id = r.workspace_id

                AND a.record_id = r.item_id

                AND a.actor_user_id = r.actor_user_id

                AND a.action = 'inventory.item.registered'

          ) <> 1

    `, [qaWorkspaces]);


    assert.equal(numeric(discrepancies), 0);


    const counts = await query(`

        SELECT

            (
                SELECT count(*)

                FROM public.inventory_item_registrations

                WHERE workspace_id = ANY($1::uuid[])

            ) AS registrations,


            (
                SELECT count(*)

                FROM public.opossum_audit_log

                WHERE workspace_id = ANY($1::uuid[])

                  AND action = 'inventory.item.registered'

            ) AS audits

    `, [qaWorkspaces]);


    assert.equal(

        counts.rows[0].registrations,

        counts.rows[0].audits

    );


    pass("Every QA registration has exactly one matching audit record.");

}


// ============================================================
// SECTION 25: AUTHORIZATION GATE CLEANUP
// ============================================================

async function verifyAuthorizationGates() {

    section("TEST 23 - AUTHORIZATION GATE CLEANUP");


    const result = await query(`

        SELECT

            (
                SELECT count(*)

                FROM public.inventory_registration_authorizations

            ) AS registration_gates,


            (
                SELECT count(*)

                FROM public.inventory_post_authorizations

            ) AS posting_gates,


            (
                SELECT count(*)

                FROM public.inventory_operation_authorizations

            ) AS operation_gates,


            (
                SELECT count(*)

                FROM public.inventory_initialization_authorizations

            ) AS initialization_gates

    `);


    for (const value of Object.values(result.rows[0])) {

        assert.equal(numeric(value), 0);

    }


    pass("All four transaction authorization tables are empty.");

}


// ============================================================
// SECTION 26: QA SECURITY CLEANUP
// ============================================================

async function cleanupQA() {

    section("TEST 24 - QA SECURITY CLEANUP");


    if (qaUsers.length === 0) {

        console.log("No committed QA users require cleanup.");

        return;

    }


    await transaction(async client => {

        await client.query(`

            UPDATE public.user_sessions

            SET revoked_at = coalesce(

                revoked_at,

                clock_timestamp()

            )

            WHERE user_id = ANY($1::uuid[])

        `, [qaUsers]);


        await client.query(`

            UPDATE public.users

            SET status = 'disabled'

            WHERE id = ANY($1::uuid[])

        `, [qaUsers]);

    });


    const activeUsers = await scalar(`

        SELECT count(*)

        FROM public.users

        WHERE id = ANY($1::uuid[])

          AND status <> 'disabled'

    `, [qaUsers]);


    const activeSessions = await scalar(`

        SELECT count(*)

        FROM public.user_sessions

        WHERE user_id = ANY($1::uuid[])

          AND revoked_at IS NULL

    `, [qaUsers]);


    assert.equal(numeric(activeUsers), 0);

    assert.equal(numeric(activeSessions), 0);


    pass("All committed QA users disabled.");

    pass("All committed QA sessions revoked.");

}


// ============================================================
// SECTION 27: FINAL RESULTS
// ============================================================

async function printFinalResults() {

    section("MIGRATION 020 CONCURRENCY RESULTS");


    const result = await query(`

        SELECT

            (
                SELECT count(*)

                FROM public.inventory_items

                WHERE workspace_id = ANY($1::uuid[])

            ) AS qa_items,


            (
                SELECT count(*)

                FROM public.inventory_item_registrations

                WHERE workspace_id = ANY($1::uuid[])

            ) AS qa_registrations,


            (
                SELECT count(*)

                FROM public.inventory_stock_movements

                WHERE workspace_id = ANY($1::uuid[])

            ) AS qa_movements,


            (
                SELECT count(*)

                FROM public.inventory_stock_transfers

                WHERE workspace_id = ANY($1::uuid[])

            ) AS qa_transfers,


            (
                SELECT count(*)

                FROM public.inventory_stock_reversals

                WHERE workspace_id = ANY($1::uuid[])

            ) AS qa_reversals,


            (
                SELECT count(*)

                FROM public.inventory_request_registry

                WHERE workspace_id = ANY($1::uuid[])

            ) AS qa_registry,


            (
                SELECT count(*)

                FROM public.inventory_reference_sequences

                WHERE workspace_id = ANY($1::uuid[])

            ) AS qa_reference_counters

    `, [qaWorkspaces]);


    console.table(result.rows);


    console.log("Run ID:", RUN_ID);

    console.log("QA workspaces:", qaWorkspaces.length);

    console.log("QA users:", qaUsers.length);

    console.log("Passed assertions:", passed);

    console.log("Failed test groups:", failed);

    console.log("Retryable transaction failures:", retryCount);


    console.log(

        "Historical QA records retained:",

        "YES"

    );

}


// ============================================================
// SECTION 28: MAIN EXECUTION
// ============================================================

let databaseVerified = false;


try {

    await verifyDatabase();

    databaseVerified = true;


    section("TEST 02 - INITIAL HISTORICAL RECONCILIATION");


    await reconcileRegistry();


    const historicalItems = await captureHistoricalItems();


    console.log(

        "Historical items captured:",

        historicalItems.length

    );


    pass("Initial global request registry reconciled.");


    const mainFixture = await createWorkspace(

        "Main-Concurrency"

    );


    await testIdenticalRegistrations(mainFixture);

    await testIndependentRegistrations(mainFixture);

    await testCalculatedRegistrations(mainFixture);

    await testOpeningStock(mainFixture);

    await testDuplicateSku(mainFixture);

    await testConflictingPayloads(mainFixture);

    await testWorkspaceIsolation();

    await testRollbackRecovery();

    await testAllOperationCollisions();

    await testStrictIsolation();

    await testAuthorizationChanges();


    section("TEST 19 - HISTORICAL REFERENCE PROTECTION");


    await verifyHistoricalItems(historicalItems);


    pass("All original historical item records remain unchanged.");


    section("TEST 20 - GLOBAL REGISTRY RECONCILIATION");


    await reconcileRegistry();


    pass("All four global request classifications reconcile.");


    await reconcileStockLedgers();

    await reconcileRegistrationAudits();

    await verifyAuthorizationGates();


} catch (error) {

    failed++;

    console.error("");

    console.error("CONCURRENCY TEST FAILURE");

    console.error("SQLSTATE:", error.code ?? "N/A");

    console.error("Message:", error.message);

    console.error(error);

    process.exitCode = 1;


} finally {

    if (databaseVerified) {

        try {

            await cleanupQA();

            await printFinalResults();

        } catch (cleanupError) {

            failed++;

            console.error(

                "QA CLEANUP OR RECONCILIATION FAILURE:",

                cleanupError

            );

            process.exitCode = 1;

        }

    }


    await pool.end();

}


if (failed === 0) {

    console.log("");

    console.log(

        "SUCCESS: Migration 020 Inventory registration concurrency suite completed."

    );

} else {

    console.log("");

    console.log(

        "FAILED: Migration 020 requires additional investigation."

    );

}


// ============================================================
// END MIGRATION 020 CONCURRENCY TEST
// ============================================================