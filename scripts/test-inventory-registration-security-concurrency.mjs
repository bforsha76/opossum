import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import pg from 'pg';
import nextEnv from '@next/env';

// ============================================================
// OPOSSUM CORE
// Optimized Processes & Smart Management
//
// Migrations 020-021
// Deterministic Inventory Registration Security Concurrency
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
    max: 12,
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

const fixtures = [];

let verified = false;
let observedBlocking = 0;
let passedScenarios = 0;


// ============================================================
// SECTION 01: DATABASE SAFETY
// ============================================================

async function verifyDatabase() {

    const identity = (

        await q(`
            SELECT
                current_database() AS db,
                host(inet_server_addr()) AS host,
                inet_server_port() AS port
        `)

    ).rows[0];

    assert.deepEqual(identity, {
        db: 'opossum_dev_migration_test',
        host: '127.0.0.1',
        port: 5432
    });

    const migrations = (

        await q(`
            SELECT count(*)::int AS n
            FROM public.schema_migrations
            WHERE version IN ('020','021')
        `)

    ).rows[0];

    assert.equal(migrations.n, 2);

    verified = true;

    say('Isolated database and Migrations 020-021 verified');
}


// ============================================================
// SECTION 02: CREATE AUTHENTICATED QA FIXTURES
// ============================================================

async function createFixture(label) {

    const fixture = {
        label,
        workspace: uuid(),
        owner: uuid(),
        session: uuid(),
        request: uuid()
    };

    const client = await pool.connect();

    try {

        await client.query('BEGIN');

        await client.query(`
            INSERT INTO public.users(
                id,email,display_name
            )
            VALUES($1,$2,$3)
        `, [
            fixture.owner,
            fixture.owner + '@example.invalid',
            'Inventory Registration Security QA'
        ]);

        await client.query(`
            INSERT INTO public.workspaces(
                id,name,slug
            )
            VALUES($1,$2,$3)
        `, [
            fixture.workspace,
            'Registration Security QA ' + label,
            'inv-security-qa-' + fixture.workspace
        ]);

        await client.query(`
            INSERT INTO public.workspace_members(
                workspace_id,user_id,role
            )
            VALUES($1,$2,'owner')
        `, [
            fixture.workspace,
            fixture.owner
        ]);

        await client.query(`
            INSERT INTO public.user_sessions(
                id,user_id,token_hash,expires_at
            )
            VALUES(
                $1,$2,$3,
                clock_timestamp()+interval '1 hour'
            )
        `, [
            fixture.session,
            fixture.owner,
            createHash('sha256')
                .update(uuid())
                .digest('hex')
        ]);

        await client.query(`
            SELECT public.initialize_inventory_workspace(
                $1,$2,$3
            )
        `, [
            fixture.workspace,
            fixture.owner,
            fixture.session
        ]);

        const profile = (

            await client.query(`
                SELECT
                    p.record_id,
                    v.category_id,
                    v.output_unit_id

                FROM public.inventory_material_profiles p

                JOIN public.inventory_material_profile_versions v
                  ON v.workspace_id=p.workspace_id
                 AND v.profile_id=p.record_id

                WHERE p.workspace_id=$1
                  AND p.template_key='rough-lumber'
                  AND v.version_number=1
            `, [fixture.workspace])

        ).rows[0];

        assert.ok(profile);

        const location = (

            await client.query(`
                SELECT l.id
                FROM public.inventory_locations l
                JOIN public.inventory_warehouses w
                  ON w.workspace_id=l.workspace_id
                 AND w.id=l.warehouse_id
                WHERE l.workspace_id=$1
                  AND w.code='MAIN'
                  AND l.code='GENERAL'
            `, [fixture.workspace])

        ).rows[0];

        assert.ok(location);

        fixture.payload = {
            name: 'Security QA Calculated Lumber',
            sku: 'SECURITY-QA-001',
            categoryId: profile.category_id,
            unitId: profile.output_unit_id,
            unitCost: 0,
            registrationMode: 'calculated',
            profileId: profile.record_id,
            profileVersion: 1,
            dimensions: {
                A: 2,
                B: 8,
                C: 10
            },
            pieces: 5,
            openingLocationId: location.id,
            lotCode: 'SECURITY-QA-LOT'
        };

        await client.query('COMMIT');

        fixtures.push(fixture);

        console.log(
            'QA fixture:',
            label,
            fixture.workspace
        );

        return fixture;

    } catch (error) {

        await client.query('ROLLBACK')
            .catch(() => {});

        throw error;

    } finally {

        client.release();

    }
}


// ============================================================
// SECTION 03: REGISTRATION HELPER
// ============================================================

async function register(
    fixture,
    client = pool,
    request = fixture.request,
    payload = fixture.payload
) {

    const result = await client.query(`
        SELECT public.register_inventory_item(
            $1,$2,$3,$4,$5::jsonb
        ) AS result
    `, [
        fixture.workspace,
        fixture.owner,
        fixture.session,
        request,
        JSON.stringify(payload)
    ]);

    return result.rows[0].result;
}


// ============================================================
// SECTION 04: DETERMINISTIC BLOCKING OBSERVATION
// ============================================================

async function assertBlocking(
    waitingPid,
    blockerPid
) {

    for (let i = 0; i < 100; i++) {

        const result = await q(`
            SELECT pg_blocking_pids($1)
                AS blockers
        `, [waitingPid]);

        if (
            result.rows[0].blockers.includes(
                blockerPid
            )
        ) {

            observedBlocking++;

            say(
                'Actual PostgreSQL blocking observed: ' +
                waitingPid + ' blocked by ' + blockerPid
            );

            return;
        }

        await delay(50);
    }

    assert.fail(
        'Expected PostgreSQL transaction blocking was not observed'
    );
}


// ============================================================
// SECTION 05: CAPTURE PERSISTENT INVENTORY STATE
// ============================================================

async function snapshot(workspace) {

    return (

        await q(`
            SELECT jsonb_build_object(

                'items', (
                    SELECT jsonb_agg(
                        to_jsonb(t) ORDER BY record_id
                    )
                    FROM public.inventory_items t
                    WHERE workspace_id=$1
                ),

                'records', (
                    SELECT jsonb_agg(
                        to_jsonb(t) ORDER BY id
                    )
                    FROM public.opossum_records t
                    WHERE workspace_id=$1
                ),

                'registrations', (
                    SELECT jsonb_agg(
                        to_jsonb(t) ORDER BY id
                    )
                    FROM public.inventory_item_registrations t
                    WHERE workspace_id=$1
                ),

                'lots', (
                    SELECT jsonb_agg(
                        to_jsonb(t) ORDER BY id
                    )
                    FROM public.inventory_lots t
                    WHERE workspace_id=$1
                ),

                'movements', (
                    SELECT jsonb_agg(
                        to_jsonb(t) ORDER BY id
                    )
                    FROM public.inventory_stock_movements t
                    WHERE workspace_id=$1
                ),

                'balances', (
                    SELECT jsonb_agg(
                        to_jsonb(t) ORDER BY id
                    )
                    FROM public.inventory_stock_balances t
                    WHERE workspace_id=$1
                ),

                'registry', (
                    SELECT jsonb_agg(
                        to_jsonb(t) ORDER BY request_id
                    )
                    FROM public.inventory_request_registry t
                    WHERE workspace_id=$1
                ),

                'audits', (
                    SELECT jsonb_agg(
                        to_jsonb(t) ORDER BY id
                    )
                    FROM public.opossum_audit_log t
                    WHERE workspace_id=$1
                ),

                'referenceCounter', (
                    SELECT to_jsonb(t)
                    FROM public.inventory_reference_sequences t
                    WHERE workspace_id=$1
                )

            ) AS snapshot
        `, [workspace])

    ).rows[0].snapshot;
}


// ============================================================
// SECTION 06: AUTHORIZATION MODIFICATION HELPERS
// ============================================================

async function changeAuthorization(
    fixture,
    type,
    client
) {

    let result;

    if (type === 'session') {

        result = await client.query(`
            UPDATE public.user_sessions
            SET revoked_at=clock_timestamp()
            WHERE id=$1
              AND revoked_at IS NULL
        `, [fixture.session]);

    } else if (type === 'membership') {

        result = await client.query(`
            UPDATE public.workspace_members
            SET status='suspended'
            WHERE workspace_id=$1
              AND user_id=$2
        `, [
            fixture.workspace,
            fixture.owner
        ]);

    } else if (type === 'role') {

        result = await client.query(`
            UPDATE public.workspace_members
            SET role='viewer'
            WHERE workspace_id=$1
              AND user_id=$2
        `, [
            fixture.workspace,
            fixture.owner
        ]);

    } else {

        throw new Error(
            'Unsupported authorization change: ' + type
        );

    }

    assert.equal(result.rowCount, 1);

    return result;
}


// ============================================================
// SECTION 07: VERIFY SUCCESSFUL REGISTRATION
// ============================================================

async function verifyRegistration(
    fixture,
    result
) {

    assert.ok(result.itemId);
    assert.ok(result.registrationId);
    assert.ok(result.openingMovementId);
    assert.ok(result.openingLotId);

    assert.equal(
        result.referenceNumber,
        'INV-000001'
    );

    assert.equal(
        Number(result.openingQuantity),
        66.666667
    );

    assert.equal(result.replayed, false);

    const measurement =
        result.measurementSnapshot;

    assert.equal(measurement.snapshotVersion, 2);

    assert.equal(
        measurement.calculationEngine,
        'rational-v1'
    );

    assert.equal(
        measurement.calculatedNumerator,
        '40'
    );

    assert.equal(
        measurement.calculatedDenominator,
        '3'
    );

    const checks = (

        await q(`
            SELECT

                (
                    SELECT count(*)::int
                    FROM public.inventory_items
                    WHERE workspace_id=$1
                      AND record_id=$2
                      AND measurement_snapshot=$6::jsonb
                ) AS items,

                (
                    SELECT count(*)::int
                    FROM public.inventory_item_registrations
                    WHERE workspace_id=$1
                      AND item_id=$2
                      AND id=$3
                      AND opening_quantity=66.666667
                      AND measurement_snapshot=$6::jsonb
                ) AS registrations,

                (
                    SELECT count(*)::int
                    FROM public.inventory_stock_movements
                    WHERE workspace_id=$1
                      AND id=$4
                      AND item_id=$2
                      AND quantity_before=0
                      AND quantity_after=66.666667
                      AND quantity_change=66.666667
                ) AS movements,

                (
                    SELECT count(*)::int
                    FROM public.inventory_lots
                    WHERE workspace_id=$1
                      AND id=$5
                      AND item_id=$2
                ) AS lots,

                (
                    SELECT count(*)::int
                    FROM public.inventory_stock_balances
                    WHERE workspace_id=$1
                      AND item_id=$2
                      AND lot_id=$5
                      AND quantity=66.666667
                ) AS balances,

                (
                    SELECT count(*)::int
                    FROM public.opossum_audit_log
                    WHERE workspace_id=$1
                      AND record_id=$2
                      AND action='inventory.item.registered'
                      AND new_data->'registration'
                                  ->'measurementSnapshot'
                          =$6::jsonb
                ) AS registration_audits,

                (
                    SELECT count(*)::int
                    FROM public.inventory_request_registry
                    WHERE workspace_id=$1
                ) AS registry,

                (
                    SELECT last_number::int
                    FROM public.inventory_reference_sequences
                    WHERE workspace_id=$1
                ) AS reference_counter

        `, [
            fixture.workspace,
            result.itemId,
            result.registrationId,
            result.openingMovementId,
            result.openingLotId,
            JSON.stringify(measurement)
        ])

    ).rows[0];

    assert.deepEqual(checks, {
        items: 1,
        registrations: 1,
        movements: 1,
        lots: 1,
        balances: 1,
        registration_audits: 1,
        registry: 2,
        reference_counter: 1
    });

    say(
        fixture.label +
        ': committed registration, lot, stock and audit reconcile'
    );
}


// ============================================================
// SECTION 08: AUTHORIZATION CHANGE WINS RACE
// ============================================================

async function authorizationWins(
    type,
    expectedCode
) {

    const fixture = await createFixture(
        type + '-authorization-wins'
    );

    const before = await snapshot(
        fixture.workspace
    );

    const a = await pool.connect();
    const b = await pool.connect();

    let pending;

    try {

        await a.query(
            'BEGIN ISOLATION LEVEL READ COMMITTED'
        );

        await changeAuthorization(
            fixture,
            type,
            a
        );

        pending = register(
            fixture,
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

        const outcome = await pending;

        assert.ok(
            outcome.error,
            'Unauthorized registration unexpectedly succeeded'
        );

        assert.equal(
            outcome.error.code,
            expectedCode
        );

        assert.deepEqual(
            await snapshot(fixture.workspace),
            before
        );

        passedScenarios++;

        say(
            type +
            ' authorization change wins race [' +
            expectedCode +
            '], no Inventory side effects'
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
// SECTION 09: REGISTRATION WINS AUTHORIZATION RACE
// ============================================================

async function registrationWins(
    type,
    expectedCode
) {

    const fixture = await createFixture(
        'registration-wins-' + type
    );

    const a = await pool.connect();
    const b = await pool.connect();

    let pending;

    try {

        await a.query(
            'BEGIN ISOLATION LEVEL READ COMMITTED'
        );

        const registration = await register(
            fixture,
            a
        );

        pending = changeAuthorization(
            fixture,
            type,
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

        const outcome = await pending;

        assert.ok(
            !outcome.error,
            outcome.error?.message
        );

        await verifyRegistration(
            fixture,
            registration
        );

        const beforeReplay = await snapshot(
            fixture.workspace
        );

        await assert.rejects(
            register(fixture),
            error => error.code === expectedCode
        );

        assert.deepEqual(
            await snapshot(fixture.workspace),
            beforeReplay
        );

        passedScenarios++;

        say(
            'Registration wins ' + type +
            ' race; subsequent replay rejected [' +
            expectedCode + ']'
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
// SECTION 10: CONCURRENT ROLLBACK AND RECOVERY
// ============================================================

async function rollbackRecovery() {

    const fixture = await createFixture(
        'registration-rollback-recovery'
    );

    const a = await pool.connect();
    const b = await pool.connect();

    let pending;

    try {

        await a.query('BEGIN');

        const abandoned = await register(
            fixture,
            a
        );

        pending = register(
            fixture,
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

        const recovered = await pending;

        assert.ok(
            !recovered.error,
            recovered.error?.message
        );

        assert.notEqual(
            recovered.result.itemId,
            abandoned.itemId
        );

        assert.notEqual(
            recovered.result.registrationId,
            abandoned.registrationId
        );

        assert.notEqual(
            recovered.result.openingMovementId,
            abandoned.openingMovementId
        );

        assert.notEqual(
            recovered.result.openingLotId,
            abandoned.openingLotId
        );

        assert.equal(
            recovered.result.referenceNumber,
            abandoned.referenceNumber
        );

        await verifyRegistration(
            fixture,
            recovered.result
        );

        const abandonedRecords = (

            await q(`
                SELECT

                    (
                        SELECT count(*)::int
                        FROM public.opossum_records
                        WHERE id=$1
                    ) AS central_records,

                    (
                        SELECT count(*)::int
                        FROM public.inventory_items
                        WHERE record_id=$1
                    ) AS items,

                    (
                        SELECT count(*)::int
                        FROM public.inventory_item_registrations
                        WHERE id=$2
                    ) AS registrations,

                    (
                        SELECT count(*)::int
                        FROM public.inventory_stock_movements
                        WHERE id=$3
                    ) AS movements,

                    (
                        SELECT count(*)::int
                        FROM public.inventory_lots
                        WHERE id=$4
                    ) AS lots,

                    (
                        SELECT count(*)::int
                        FROM public.opossum_audit_log
                        WHERE record_id=$1
                    ) AS audits

            `, [
                abandoned.itemId,
                abandoned.registrationId,
                abandoned.openingMovementId,
                abandoned.openingLotId
            ])

        ).rows[0];

        assert.deepEqual(abandonedRecords, {
            central_records: 0,
            items: 0,
            registrations: 0,
            movements: 0,
            lots: 0,
            audits: 0
        });

        passedScenarios++;

        say(
            'Blocked registration recovered after rollback ' +
            'without orphaned records or reference gaps'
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
// SECTION 11: IDENTICAL CONCURRENT REQUEST
// ============================================================

async function identicalRequestRace() {

    const fixture = await createFixture(
        'identical-registration-request'
    );

    const a = await pool.connect();
    const b = await pool.connect();

    let pending;

    try {

        await a.query('BEGIN');

        const original = await register(
            fixture,
            a
        );

        pending = register(
            fixture,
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

        const outcome = await pending;

        assert.ok(
            !outcome.error,
            outcome.error?.message
        );

        assert.deepEqual(
            outcome.result,
            {
                ...original,
                replayed: true
            }
        );

        await verifyRegistration(
            fixture,
            original
        );

        passedScenarios++;

        say(
            'Concurrent identical request returned ' +
            'original registration without duplication'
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
// SECTION 12: CONFLICTING CONCURRENT REQUEST
// ============================================================

async function conflictingRequestRace() {

    const fixture = await createFixture(
        'conflicting-registration-request'
    );

    const a = await pool.connect();
    const b = await pool.connect();

    let pending;

    try {

        await a.query('BEGIN');

        const original = await register(
            fixture,
            a
        );

        const conflictingPayload = {
            ...fixture.payload,
            pieces: 6
        };

        pending = register(
            fixture,
            b,
            fixture.request,
            conflictingPayload
        ).then(
            result => ({ result }),
            error => ({ error })
        );

        await assertBlocking(
            b.processID,
            a.processID
        );

        await a.query('COMMIT');

        const outcome = await pending;

        assert.ok(outcome.error);

        assert.equal(
            outcome.error.code,
            '23505'
        );

        await verifyRegistration(
            fixture,
            original
        );

        const before = await snapshot(
            fixture.workspace
        );

        await assert.rejects(
            register(
                fixture,
                pool,
                fixture.request,
                conflictingPayload
            ),
            error => error.code === '23505'
        );

        assert.deepEqual(
            await snapshot(fixture.workspace),
            before
        );

        passedScenarios++;

        say(
            'Conflicting concurrent request rejected [23505] ' +
            'without additional registration'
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
// SECTION 13: FINAL INTEGRITY RECONCILIATION
// ============================================================

async function verifyIntegrity() {

    const workspaceIds = fixtures.map(
        fixture => fixture.workspace
    );

    const totals = (

        await q(`
            SELECT

                (
                    SELECT count(*)::int
                    FROM public.inventory_items
                    WHERE workspace_id=ANY($1::uuid[])
                ) AS items,

                (
                    SELECT count(*)::int
                    FROM public.inventory_item_registrations
                    WHERE workspace_id=ANY($1::uuid[])
                ) AS registrations,

                (
                    SELECT count(*)::int
                    FROM public.inventory_stock_movements
                    WHERE workspace_id=ANY($1::uuid[])
                ) AS movements,

                (
                    SELECT count(*)::int
                    FROM public.inventory_stock_balances
                    WHERE workspace_id=ANY($1::uuid[])
                ) AS balances,

                (
                    SELECT count(*)::int
                    FROM public.inventory_lots
                    WHERE workspace_id=ANY($1::uuid[])
                ) AS lots,

                (
                    SELECT count(*)::int
                    FROM public.inventory_request_registry
                    WHERE workspace_id=ANY($1::uuid[])
                ) AS registry,

                (
                    SELECT count(*)::int
                    FROM public.opossum_audit_log
                    WHERE workspace_id=ANY($1::uuid[])
                      AND action='inventory.item.registered'
                ) AS registration_audits,

                (
                    SELECT count(*)::int
                    FROM public.inventory_reference_sequences
                    WHERE workspace_id=ANY($1::uuid[])
                      AND last_number=1
                ) AS reference_counters

        `, [workspaceIds])

    ).rows[0];

    assert.deepEqual(totals, {
        items: 6,
        registrations: 6,
        movements: 6,
        balances: 6,
        lots: 6,
        registry: 12,
        registration_audits: 6,
        reference_counters: 6
    });

    const ledger = (

        await q(`
            SELECT count(*)::int AS discrepancies
            FROM public.inventory_stock_balances b
            WHERE b.workspace_id=ANY($1::uuid[])
              AND b.quantity IS DISTINCT FROM (
                  SELECT coalesce(
                      sum(m.quantity_change),0
                  )
                  FROM public.inventory_stock_movements m
                  WHERE m.workspace_id=b.workspace_id
                    AND m.balance_id=b.id
              )
        `, [workspaceIds])

    ).rows[0];

    assert.equal(ledger.discrepancies, 0);

    const registry = (

        await q(`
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

            SELECT count(*)::int AS discrepancies

            FROM operations o

            FULL OUTER JOIN
                public.inventory_request_registry r

              ON r.workspace_id=o.workspace_id
             AND r.request_id=o.request_id

            WHERE o.request_id IS NULL
               OR r.request_id IS NULL
               OR o.operation_type
                    IS DISTINCT FROM r.operation_type
               OR o.operation_id
                    IS DISTINCT FROM r.operation_id
               OR o.created_at
                    IS DISTINCT FROM r.created_at
        `)

    ).rows[0];

    assert.equal(registry.discrepancies, 0);

    const gates = (

        await q(`
            SELECT

                (
                    SELECT count(*)::int
                    FROM public.inventory_post_authorizations
                ) AS stock_gates,

                (
                    SELECT count(*)::int
                    FROM public.inventory_operation_authorizations
                ) AS operation_gates,

                (
                    SELECT count(*)::int
                    FROM public.inventory_initialization_authorizations
                ) AS initialization_gates,

                (
                    SELECT count(*)::int
                    FROM public.inventory_registration_authorizations
                ) AS registration_gates
        `)

    ).rows[0];

    assert.deepEqual(gates, {
        stock_gates: 0,
        operation_gates: 0,
        initialization_gates: 0,
        registration_gates: 0
    });

    assert.equal(fixtures.length, 9);
    assert.equal(passedScenarios, 9);
    assert.equal(observedBlocking, 9);

    console.log('');
    console.log('============================================');
    console.log('REGISTRATION SECURITY CONCURRENCY RESULTS');
    console.log('============================================');

    console.log('QA workspaces:', fixtures.length);
    console.log('Security scenarios passed:', passedScenarios);
    console.log('Actual lock waits observed:', observedBlocking);

    console.log(totals);

    console.log(
        'Ledger discrepancies:',
        ledger.discrepancies
    );

    console.log(
        'Global registry discrepancies:',
        registry.discrepancies
    );

    console.log(gates);

    console.log('============================================');

    say(
        'All deterministic registration security tests completed'
    );
}


// ============================================================
// SECTION 14: SECURE QA CLEANUP
// ============================================================

async function cleanup() {

    if (!verified || fixtures.length === 0) {
        return;
    }

    const userIds = fixtures.map(
        fixture => fixture.owner
    );

    const sessionIds = fixtures.map(
        fixture => fixture.session
    );

    await q(`
        UPDATE public.user_sessions
        SET revoked_at=clock_timestamp()
        WHERE id=ANY($1::uuid[])
          AND revoked_at IS NULL
    `, [sessionIds]);

    await q(`
        UPDATE public.users
        SET status='disabled'
        WHERE id=ANY($1::uuid[])
    `, [userIds]);

    const remaining = (

        await q(`
            SELECT

                (
                    SELECT count(*)::int
                    FROM public.users
                    WHERE id=ANY($1::uuid[])
                      AND status<>'disabled'
                ) AS active_users,

                (
                    SELECT count(*)::int
                    FROM public.user_sessions
                    WHERE id=ANY($2::uuid[])
                      AND revoked_at IS NULL
                ) AS unrevoked_sessions

        `, [
            userIds,
            sessionIds
        ])

    ).rows[0];

    assert.deepEqual(remaining, {
        active_users: 0,
        unrevoked_sessions: 0
    });

    say('All fictional QA users disabled');
    say('All fictional QA sessions revoked');

    console.log(
        'Immutable QA transaction history retained.'
    );
}


// ============================================================
// SECTION 15: MAIN TEST EXECUTION
// ============================================================

try {

    await verifyDatabase();

    // Authorization change wins.

    await authorizationWins(
        'session',
        '28000'
    );

    await authorizationWins(
        'membership',
        '42501'
    );

    await authorizationWins(
        'role',
        '42501'
    );

    // Registration wins.

    await registrationWins(
        'session',
        '28000'
    );

    await registrationWins(
        'membership',
        '42501'
    );

    await registrationWins(
        'role',
        '42501'
    );

    // Transaction recovery and request identity.

    await rollbackRecovery();

    await identicalRequestRace();

    await conflictingRequestRace();

    // Global reconciliation.

    await verifyIntegrity();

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

        await cleanup();

    } catch (error) {

        console.error(
            'QA cleanup failed:',
            error.message
        );

        process.exitCode = 1;

    }

    await pool.end();

}

// ============================================================
// END OF SECURITY CONCURRENCY TEST
// ============================================================