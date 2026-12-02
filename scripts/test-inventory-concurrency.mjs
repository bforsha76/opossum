// ============================================================
// OPOSSUM CORE
// Migration 016 Stock Posting Concurrency Regression
// Migration 020 Compatible
//
// Supports the legacy fixture architecture before Migration 020
// and controlled item registration after Migration 020.
//
// ISOLATED MIGRATION TEST DATABASE ONLY
// ============================================================

import assert from "node:assert/strict";

import {
    randomUUID,
    createHash
} from "node:crypto";

import pg from "pg";

import nextEnv from "@next/env";

nextEnv.loadEnvConfig(process.cwd(), true);


// ============================================================
// DATABASE SAFETY
// ============================================================

const url = new URL(process.env.DATABASE_URL);

assert.equal(url.hostname, "127.0.0.1");

assert.equal(url.port, "5432");

assert.equal(url.pathname, "/opossum_dev");

assert.equal(url.search, "");

url.pathname = "/opossum_dev_migration_test";


const pool = new pg.Pool({

    connectionString: url.toString(),

    max: 24,

    connectionTimeoutMillis: 5000,

    statement_timeout: 30000,

    lock_timeout: 15000

});


// ============================================================
// QA IDENTITIES
// ============================================================

const uuid = randomUUID;

const w = uuid();

const owner = uuid();

const member = uuid();

const so = uuid();

const sm = uuid();

let cat = uuid();

let unit = uuid();

let wh = uuid();

let loc = uuid();

const items = Array.from(
    { length: 7 },
    uuid
);

let migration020 = false;

let verified = false;


// ============================================================
// GENERAL HELPERS
// ============================================================

const q = (sql, args = []) =>
    pool.query(sql, args);


const say = message =>
    console.log("PASS: " + message);


const post = (

    item,

    kind,

    amount,

    request = uuid(),

    actor = owner,

    session = so,

    client = pool

) => client.query(

    `SELECT public.post_inventory_stock(
        $1,$2,$3,$4,$5,$6,NULL,$7,$8,$9
    ) AS result`,

    [
        w,
        actor,
        session,
        request,
        item,
        loc,
        kind,
        String(amount),
        "QA concurrency"
    ]

).then(result => result.rows[0].result);


// ============================================================
// BALANCE ASSERTIONS
// ============================================================

async function balance(item, quantity, count) {

    const result = await q(`

        SELECT

            count(*)::int AS balances,

            coalesce(sum(quantity),0)::text
                AS quantity

        FROM public.inventory_stock_balances

        WHERE workspace_id = $1

          AND item_id = $2

    `, [w, item]);


    assert.equal(result.rows[0].balances, 1);

    assert.equal(

        result.rows[0].quantity,

        quantity + ".000000"

    );


    const movements = await q(`

        SELECT count(*)::int AS n

        FROM public.inventory_stock_movements

        WHERE workspace_id = $1

          AND item_id = $2

    `, [w, item]);


    assert.equal(movements.rows[0].n, count);

}


// ============================================================
// CONCURRENT OUTCOME ASSERTIONS
// ============================================================

async function outcomes(

    promises,

    success,

    errorCode

) {

    const results = await Promise.allSettled(promises);


    assert.equal(

        results.filter(
            x => x.status === "fulfilled"
        ).length,

        success,

        results.filter(
            x => x.status === "rejected"
        ).map(
            x => `${x.reason.code}: ${x.reason.message}`
        ).join("\n")

    );


    for (const result of results) {

        if (result.status === "rejected") {

            assert.equal(

                result.reason.code,

                errorCode,

                result.reason.message

            );

        }

    }


    return results.filter(

        x => x.status === "fulfilled"

    ).map(

        x => x.value

    );

}


// ============================================================
// DETERMINISTIC LOCK-WAIT ASSERTIONS
// ============================================================

async function blocked(

    label,

    sql,

    args,

    item,

    code

) {

    const a = await pool.connect();

    const b = await pool.connect();

    let pending;


    try {

        await a.query("BEGIN");

        await a.query(sql, args);


        const pid = (

            await b.query(
                "SELECT pg_backend_pid() AS pid"
            )

        ).rows[0].pid;


        pending = post(

            item,

            "received",

            1,

            uuid(),

            member,

            sm,

            b

        ).then(

            value => ({ value }),

            error => ({ error })

        );


        let observed = false;


        for (let i = 0; i < 100; i++) {

            const result = await q(

                `SELECT pg_blocking_pids($1)
                    AS blockers`,

                [pid]

            );


            if (

                result.rows[0].blockers.includes(
                    a.processID
                )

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

            "Expected lock wait not observed"

        );


        await a.query("COMMIT");


        const result = await pending;


        assert.equal(

            result.error?.code,

            code,

            result.error?.message

        );


        say(label + " (actual blocking observed)");

    } finally {

        await a.query("ROLLBACK").catch(() => {});


        if (pending) {

            await pending;

        }


        a.release();

        b.release();

    }

}


// ============================================================
// CREATE WORKSPACE AND SECURITY IDENTITIES
// ============================================================

async function createFixtures() {

    const client = await pool.connect();


    try {

        await client.query("BEGIN");


        await client.query(`

            INSERT INTO public.workspaces(

                id,

                name,

                slug

            )

            VALUES($1,$2,$3)

        `, [

            w,

            "Inventory concurrency QA",

            "inv-concurrency-" + w

        ]);


        for (const [user, session, role] of [

            [owner, so, "owner"],

            [member, sm, "member"]

        ]) {

            await client.query(`

                INSERT INTO public.users(

                    id,

                    email,

                    display_name

                )

                VALUES($1,$2,$3)

            `, [

                user,

                user + "@example.invalid",

                "QA " + role

            ]);


            await client.query(`

                INSERT INTO public.workspace_members(

                    workspace_id,

                    user_id,

                    role

                )

                VALUES($1,$2,$3)

            `, [

                w,

                user,

                role

            ]);


            await client.query(`

                INSERT INTO public.user_sessions(

                    id,

                    user_id,

                    token_hash,

                    expires_at

                )

                VALUES(

                    $1,

                    $2,

                    $3,

                    clock_timestamp()
                        + interval '1 hour'

                )

            `, [

                session,

                user,

                createHash("sha256")

                    .update(uuid())

                    .digest("hex")

            ]);

        }


        if (migration020) {

            await createControlledFixtures(client);

        } else {

            await createLegacyFixtures(client);

        }


        await client.query("COMMIT");

    } catch (error) {

        await client.query("ROLLBACK");

        throw error;

    } finally {

        client.release();

    }


    console.log("QA workspace:", w);

}


// ============================================================
// MIGRATION 020 CONTROLLED FIXTURE CREATION
// ============================================================

async function createControlledFixtures(client) {

    await client.query(`

        SELECT public.initialize_inventory_workspace(

            $1,

            $2,

            $3

        )

    `, [w, owner, so]);


    const category = await client.query(`

        SELECT id

        FROM public.inventory_categories

        WHERE workspace_id = $1

          AND name = 'Hardware'

    `, [w]);


    const measurementUnit = await client.query(`

        SELECT id

        FROM public.inventory_units

        WHERE workspace_id = $1

          AND code = 'each'

    `, [w]);


    const location = await client.query(`

        SELECT

            l.id,

            l.warehouse_id

        FROM public.inventory_locations l

        JOIN public.inventory_warehouses h

          ON h.workspace_id = l.workspace_id

         AND h.id = l.warehouse_id

        WHERE l.workspace_id = $1

          AND l.code = 'GENERAL'

          AND h.code = 'MAIN'

    `, [w]);


    assert.equal(category.rows.length, 1);

    assert.equal(measurementUnit.rows.length, 1);

    assert.equal(location.rows.length, 1);


    cat = category.rows[0].id;

    unit = measurementUnit.rows[0].id;

    loc = location.rows[0].id;

    wh = location.rows[0].warehouse_id;


    for (

        let index = 0;

        index < items.length;

        index++

    ) {

        const payload = {

            name: "QA item",

            sku: items[index],

            categoryId: cat,

            unitId: unit,

            unitCost: 0,

            registrationMode: "deferred"

        };


        const response = await client.query(`

            SELECT public.register_inventory_item(

                $1,

                $2,

                $3,

                $4,

                $5::jsonb

            ) AS result

        `, [

            w,

            owner,

            so,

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


        items[index] = result.itemId;

    }


    const fixtureState = await client.query(`

        SELECT

            (
                SELECT count(*)::int

                FROM public.inventory_items

                WHERE workspace_id = $1

            ) AS items,

            (
                SELECT count(*)::int

                FROM public.inventory_item_registrations

                WHERE workspace_id = $1

            ) AS registrations,

            (
                SELECT count(*)::int

                FROM public.inventory_stock_movements

                WHERE workspace_id = $1

            ) AS movements,

            (
                SELECT count(*)::int

                FROM public.inventory_stock_balances

                WHERE workspace_id = $1

            ) AS balances

    `, [w]);


    assert.deepEqual(

        fixtureState.rows[0],

        {

            items: 7,

            registrations: 7,

            movements: 0,

            balances: 0

        }

    );


    say("Seven controlled item fixtures created.");

    say("Deferred registration preserved empty stock.");

}


// ============================================================
// LEGACY FIXTURE CREATION
// ============================================================

async function createLegacyFixtures(client) {

    await client.query(`

        INSERT INTO public.inventory_categories(

            id,

            workspace_id,

            name

        )

        VALUES($1,$2,'QA')

    `, [cat, w]);


    await client.query(`

        INSERT INTO public.inventory_units(

            id,

            workspace_id,

            code,

            name

        )

        VALUES($1,$2,'each','Each')

    `, [unit, w]);


    await client.query(`

        INSERT INTO public.inventory_warehouses(

            id,

            workspace_id,

            code,

            name

        )

        VALUES($1,$2,'MAIN','Main')

    `, [wh, w]);


    await client.query(`

        INSERT INTO public.inventory_locations(

            id,

            workspace_id,

            warehouse_id,

            code,

            name

        )

        VALUES($1,$2,$3,'A','Rack A')

    `, [loc, w, wh]);


    for (const item of items) {

        await client.query(`

            INSERT INTO public.opossum_records(

                id,

                workspace_id,

                module_key,

                record_type,

                created_by

            )

            VALUES(

                $1,

                $2,

                'inventory',

                'item',

                $3

            )

        `, [item, w, owner]);


        await client.query(`

            INSERT INTO public.inventory_items(

                record_id,

                workspace_id,

                name,

                sku,

                category_id,

                unit_id,

                unit_cost

            )

            VALUES(

                $1,

                $2,

                'QA item',

                $3,

                $4,

                $5,

                0

            )

        `, [

            item,

            w,

            item,

            cat,

            unit

        ]);

    }


    say("Seven legacy item fixtures created.");

}


// ============================================================
// STOCK CONCURRENCY REGRESSION
// ============================================================

try {

    const identity = (

        await q(`

            SELECT

                current_database() AS db,

                host(inet_server_addr()) AS host,

                inet_server_port() AS port

        `)

    ).rows[0];


    assert.deepEqual(identity, {

        db: "opossum_dev_migration_test",

        host: "127.0.0.1",

        port: 5432

    });


    assert.equal(

        (

            await q(`

                SELECT count(*)::int AS n

                FROM public.schema_migrations

                WHERE version = '016'

            `)

        ).rows[0].n,

        1

    );


    migration020 = (

        await q(`

            SELECT EXISTS(

                SELECT 1

                FROM public.schema_migrations

                WHERE version = '020'

            ) AS installed

        `)

    ).rows[0].installed;


    verified = true;


    say("Isolated test database identity verified.");

    console.log(

        "Migration 020 compatibility mode:",

        migration020

    );


    await createFixtures();


// ============================================================
// TEST 01: CONCURRENT OVERCONSUMPTION
// ============================================================

    await post(items[0], "received", 100);


    await outcomes([

        post(items[0], "consumed", 80),

        post(

            items[0],

            "consumed",

            80,

            uuid(),

            member,

            sm

        )

    ], 1, "23514");


    await balance(items[0], 20, 2);


    say("Concurrent overconsumption prevented.");


// ============================================================
// TEST 02: CONCURRENT RECEIPTS
// ============================================================

    await post(items[1], "received", 1);


    await outcomes(

        Array.from(

            { length: 20 },

            () => post(items[1], "received", 5)

        ),

        20

    );


    await balance(items[1], 101, 21);


    say("20 concurrent receipts preserved.");


// ============================================================
// TEST 03: CONCURRENT INITIAL BALANCE
// ============================================================

    await outcomes(

        Array.from(

            { length: 10 },

            () => post(items[2], "received", 5)

        ),

        10

    );


    await balance(items[2], 50, 10);


    say("Concurrent initial balance creation.");


// ============================================================
// TEST 04: IDENTICAL REQUEST REPLAY
// ============================================================

    const request = uuid();


    const replies = await outcomes(

        Array.from(

            { length: 10 },

            () => post(

                items[3],

                "received",

                5,

                request

            )

        ),

        10

    );


    assert.equal(

        replies.filter(
            result => !result.replayed
        ).length,

        1

    );


    assert.equal(

        new Set(

            replies.map(
                result => result.movementId
            )

        ).size,

        1

    );


    await balance(items[3], 5, 1);


    say("Identical request replay.");


// ============================================================
// TEST 05: CONFLICTING REQUEST
// ============================================================

    const conflict = uuid();


    const wins = await outcomes([

        post(items[4], "received", 5, conflict),

        post(items[4], "received", 7, conflict)

    ], 1, "23505");


    await balance(

        items[4],

        Number(wins[0].quantityAfter),

        1

    );


    say("Conflicting request rejected.");


// ============================================================
// TEST 06: SESSION REVOCATION RACE
// ============================================================

    await blocked(

        "Session revocation wins",

        `UPDATE public.user_sessions

         SET revoked_at = clock_timestamp()

         WHERE id = $1`,

        [sm],

        items[5],

        "28000"

    );


    await q(`

        UPDATE public.user_sessions

        SET revoked_at = NULL

        WHERE id = $1

    `, [sm]);


// ============================================================
// TEST 07: MEMBERSHIP SUSPENSION RACE
// ============================================================

    await blocked(

        "Membership suspension wins",

        `UPDATE public.workspace_members

         SET status = 'suspended'

         WHERE workspace_id = $1

           AND user_id = $2`,

        [w, member],

        items[5],

        "42501"

    );


    await q(`

        UPDATE public.workspace_members

        SET status = 'active'

        WHERE workspace_id = $1

          AND user_id = $2

    `, [w, member]);


// ============================================================
// TEST 08: ITEM ARCHIVAL RACE
// ============================================================

    await blocked(

        "Item archival wins",

        `UPDATE public.opossum_records

         SET lifecycle_status = 'archived',

             archived_at = clock_timestamp()

         WHERE id = $1`,

        [items[6]],

        items[6],

        "55000"

    );


// ============================================================
// TEST 09: LEDGER RECONCILIATION
// ============================================================

    const check = (

        await q(`

            SELECT count(*)::int AS discrepancies

            FROM public.inventory_stock_balances b

            LEFT JOIN (

                SELECT

                    balance_id,

                    sum(quantity_change) AS net

                FROM public.inventory_stock_movements

                WHERE workspace_id = $1

                GROUP BY balance_id

            ) m ON m.balance_id = b.id

            WHERE b.workspace_id = $1

              AND b.quantity IS DISTINCT FROM m.net

        `, [w])

    ).rows[0];


    assert.equal(check.discrepancies, 0);


    say("Stock ledger reconciliation.");


// ============================================================
// TEST 10: STOCK-SPECIFIC AUDIT RECONCILIATION
// ============================================================

    const counts = (

        await q(`

            SELECT

                (
                    SELECT count(*)::int

                    FROM public.inventory_stock_balances

                    WHERE workspace_id = $1

                ) AS balances,

                (
                    SELECT count(*)::int

                    FROM public.inventory_stock_movements

                    WHERE workspace_id = $1

                ) AS movements,

                (
                    SELECT count(*)::int

                    FROM public.opossum_audit_log

                    WHERE workspace_id = $1

                      AND module_key = 'inventory'

                      AND action IN (

                          'inventory.stock.received',

                          'inventory.stock.consumed',

                          'inventory.stock.adjustment'

                      )

                ) AS audits,

                (
                    SELECT count(*)::int

                    FROM public.inventory_post_authorizations

                    WHERE workspace_id = $1

                ) AS gates

        `, [w])

    ).rows[0];


    assert.deepEqual(counts, {

        balances: 5,

        movements: 35,

        audits: 35,

        gates: 0

    });


    say("Stock audit count and posting gate cleanup.");

    console.table(counts);


// ============================================================
// TEST 11: MIGRATION 020 REGISTRY RECONCILIATION
// ============================================================

    if (migration020) {

        const registrationCounts = (

            await q(`

                SELECT

                    (
                        SELECT count(*)::int

                        FROM public.inventory_item_registrations

                        WHERE workspace_id = $1

                    ) AS registrations,

                    (
                        SELECT count(*)::int

                        FROM public.inventory_request_registry

                        WHERE workspace_id = $1

                          AND operation_type = 'item_registration'

                    ) AS registration_requests,

                    (
                        SELECT count(*)::int

                        FROM public.inventory_request_registry

                        WHERE workspace_id = $1

                          AND operation_type = 'stock_movement'

                    ) AS movement_requests,

                    (
                        SELECT count(*)::int

                        FROM public.inventory_request_registry

                        WHERE workspace_id = $1

                    ) AS total_requests,

                    (
                        SELECT count(*)::int

                        FROM public.opossum_audit_log

                        WHERE workspace_id = $1

                          AND action = 'inventory.item.registered'

                    ) AS registration_audits,

                    (
                        SELECT count(*)::int

                        FROM public.inventory_registration_authorizations

                        WHERE workspace_id = $1

                    ) AS registration_gates,

                    (
                        SELECT last_number::int

                        FROM public.inventory_reference_sequences

                        WHERE workspace_id = $1

                    ) AS reference_counter

            `, [w])

        ).rows[0];


        assert.deepEqual(registrationCounts, {

            registrations: 7,

            registration_requests: 7,

            movement_requests: 35,

            total_requests: 42,

            registration_audits: 7,

            registration_gates: 0,

            reference_counter: 7

        });


        say("Migration 020 registration reconciliation.");

        console.table(registrationCounts);

    }


    console.log("");

    console.log(

        "PASS: All concurrency tests completed."

    );


// ============================================================
// FAILURE HANDLING
// ============================================================

} catch (error) {

    console.error(

        "FAIL:",

        error.message,

        "SQLSTATE:",

        error.code ?? "n/a"

    );

    console.error(error);

    process.exitCode = 1;


// ============================================================
// QA SECURITY CLEANUP
// ============================================================

} finally {

    try {

        if (verified) {

            await q(`

                UPDATE public.user_sessions

                SET revoked_at = coalesce(

                    revoked_at,

                    clock_timestamp()

                )

                WHERE user_id IN ($1,$2)

            `, [owner, member]);


            await q(`

                UPDATE public.users

                SET status = 'disabled'

                WHERE id IN ($1,$2)

            `, [owner, member]);


            console.log(

                "QA sessions revoked and users disabled; " +

                "immutable test history retained."

            );

        }

    } catch (error) {

        console.error(

            "QA cleanup:",

            error.message

        );

        process.exitCode = 1;

    }


    await pool.end();

}


// ============================================================
// END STOCK POSTING CONCURRENCY REGRESSION
// ============================================================