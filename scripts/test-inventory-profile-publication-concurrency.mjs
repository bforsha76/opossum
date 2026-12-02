import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import pg from 'pg';
import nextEnv from '@next/env';

// ============================================================
// OPOSSUM CORE
// Migration 022
// Deterministic Material Profile Publication Concurrency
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
const q = (sql, args = []) => pool.query(sql, args);
const say = message => console.log('PASS: ' + message);
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

const fixtures = [];

let verified = false;
let passed = 0;
let blocking = 0;

// ============================================================
// DATABASE SAFETY
// ============================================================

async function verifyDatabase() {

    const identity = (await q(`
        SELECT
            current_database() AS db,
            host(inet_server_addr()) AS host,
            inet_server_port() AS port
    `)).rows[0];

    assert.deepEqual(identity, {
        db: 'opossum_dev_migration_test',
        host: '127.0.0.1',
        port: 5432
    });

    const migration = (await q(`
        SELECT max(version) AS version
        FROM public.schema_migrations
    `)).rows[0];

    assert.equal(migration.version, '022');

    verified = true;

    say('Isolated Migration 022 database verified');
}

// ============================================================
// AUTHENTICATED FIXTURES
// ============================================================

async function fixture(label) {

    const f = {
        label,
        workspace: uuid(),
        owner: uuid(),
        session: uuid(),
        request: uuid()
    };

    const c = await pool.connect();

    try {

        await c.query('BEGIN');

        await c.query(`
            INSERT INTO public.users(
                id,email,display_name
            )
            VALUES($1,$2,$3)
        `, [
            f.owner,
            f.owner + '@example.invalid',
            'Inventory Profile Publication QA'
        ]);

        await c.query(`
            INSERT INTO public.workspaces(
                id,name,slug
            )
            VALUES($1,$2,$3)
        `, [
            f.workspace,
            'Profile Publication QA ' + label,
            'inv-profile-qa-' + f.workspace
        ]);

        await c.query(`
            INSERT INTO public.workspace_members(
                workspace_id,user_id,role
            )
            VALUES($1,$2,'owner')
        `, [f.workspace, f.owner]);

        await c.query(`
            INSERT INTO public.user_sessions(
                id,user_id,token_hash,expires_at
            )
            VALUES(
                $1,$2,$3,
                clock_timestamp()+interval '1 hour'
            )
        `, [
            f.session,
            f.owner,
            createHash('sha256').update(uuid()).digest('hex')
        ]);

        await c.query(`
            SELECT public.initialize_inventory_workspace(
                $1,$2,$3
            )
        `, [f.workspace, f.owner, f.session]);

        const p = (await c.query(`
            SELECT
                p.record_id,
                v.category_id,
                v.output_unit_id
            FROM public.inventory_material_profiles p
            JOIN public.inventory_material_profile_versions v
              ON v.workspace_id=p.workspace_id
             AND v.profile_id=p.record_id
            WHERE p.workspace_id=$1
              AND p.template_key='sheet-goods'
              AND v.version_number=1
        `, [f.workspace])).rows[0];

        assert.ok(p);

        f.defaultProfile = p.record_id;

        f.payload = {
            name: 'QA Custom Area Profile',
            categoryId: p.category_id,
            outputUnitId: p.output_unit_id,
            description: 'Publication concurrency test',
            fieldDefinitions: [
                {
                    key: 'A',
                    label: 'Width',
                    unit: 'ft',
                    required: true
                },
                {
                    key: 'B',
                    label: 'Length',
                    unit: 'ft',
                    required: true
                }
            ],
            formula: 'A*B'
        };

        await c.query('COMMIT');

        fixtures.push(f);

        console.log('QA fixture:', label, f.workspace);

        return f;

    } catch (error) {

        await c.query('ROLLBACK').catch(() => {});
        throw error;

    } finally {

        c.release();

    }
}

// ============================================================
// PUBLICATION HELPERS
// ============================================================

async function create(
    f,
    c = pool,
    request = f.request,
    payload = f.payload
) {

    const r = await c.query(`
        SELECT public.create_inventory_material_profile(
            $1,$2,$3,$4,$5::jsonb
        ) AS result
    `, [
        f.workspace,
        f.owner,
        f.session,
        request,
        JSON.stringify(payload)
    ]);

    return r.rows[0].result;
}

async function publish(
    f,
    profile,
    expected,
    request,
    payload,
    c = pool
) {

    const r = await c.query(`
        SELECT public.publish_inventory_material_profile_version(
            $1,$2,$3,$4,$5,$6,$7::jsonb
        ) AS result
    `, [
        f.workspace,
        f.owner,
        f.session,
        request,
        profile,
        expected,
        JSON.stringify(payload)
    ]);

    return r.rows[0].result;
}

const outcome = promise => promise.then(
    result => ({ result }),
    error => ({ error })
);

// ============================================================
// DETERMINISTIC LOCK OBSERVATION
// ============================================================

async function assertBlocking(waiting, blocker) {

    for (let i = 0; i < 100; i++) {

        const r = await q(`
            SELECT pg_blocking_pids($1) AS blockers
        `, [waiting]);

        if (r.rows[0].blockers.includes(blocker)) {

            blocking++;

            say(
                'Actual PostgreSQL blocking observed: ' +
                waiting + ' blocked by ' + blocker
            );

            return;
        }

        await delay(50);
    }

    assert.fail('Expected transaction blocking not observed');
}

// ============================================================
// SNAPSHOT PERSISTENT PROFILE STATE
// ============================================================

async function snapshot(f) {

    return (await q(`
        SELECT jsonb_build_object(

            'profiles', (
                SELECT jsonb_agg(to_jsonb(t) ORDER BY record_id)
                FROM public.inventory_material_profiles t
                WHERE workspace_id=$1
            ),

            'versions', (
                SELECT jsonb_agg(
                    to_jsonb(t) ORDER BY profile_id,version_number
                )
                FROM public.inventory_material_profile_versions t
                WHERE workspace_id=$1
            ),

            'publications', (
                SELECT jsonb_agg(to_jsonb(t) ORDER BY id)
                FROM public.inventory_material_profile_publications t
                WHERE workspace_id=$1
            ),

            'records', (
                SELECT jsonb_agg(to_jsonb(t) ORDER BY id)
                FROM public.opossum_records t
                WHERE workspace_id=$1
            ),

            'audits', (
                SELECT jsonb_agg(to_jsonb(t) ORDER BY id)
                FROM public.opossum_audit_log t
                WHERE workspace_id=$1
            )

        ) AS snapshot
    `, [f.workspace])).rows[0].snapshot;
}

// ============================================================
// PUBLICATION HISTORY VERIFICATION
// ============================================================

async function verifyPublication(f, result, version) {

    assert.ok(result.profileId);
    assert.ok(result.publicationId);
    assert.equal(result.versionNumber, version);
    assert.equal(result.replayed, false);

    const checks = (await q(`
        SELECT

            (
                SELECT count(*)::int
                FROM public.inventory_material_profile_versions
                WHERE workspace_id=$1
                  AND profile_id=$2
                  AND version_number=$3
            ) AS versions,

            (
                SELECT count(*)::int
                FROM public.inventory_material_profile_publications
                WHERE workspace_id=$1
                  AND profile_id=$2
                  AND version_number=$3
                  AND id=$4
                  AND request_id=$5
                  AND publication_result=$6::jsonb
            ) AS publications,

            (
                SELECT count(*)::int
                FROM public.opossum_audit_log
                WHERE workspace_id=$1
                  AND record_id=$2
                  AND new_data->>'publicationId'=$4::text
                  AND new_data->>'versionNumber'=$3::text
                  AND action IN (
                      'inventory.material_profile.created',
                      'inventory.material_profile.version_published'
                  )
            ) AS audits

    `, [
        f.workspace,
        result.profileId,
        version,
        result.publicationId,
        result.requestId,
        JSON.stringify(result)
    ])).rows[0];

    assert.deepEqual(checks, {
        versions: 1,
        publications: 1,
        audits: 1
    });
}

// ============================================================
// TRANSACTION RACE HARNESS
// ============================================================

async function race(first, second, release, inspect) {

    const a = await pool.connect();
    const b = await pool.connect();

    let pending;

    try {

        await a.query('BEGIN ISOLATION LEVEL READ COMMITTED');

        const original = await first(a);

        pending = outcome(second(b));

        await assertBlocking(b.processID, a.processID);

        await a.query(release);

        const resolved = await pending;

        await inspect(original, resolved);

    } finally {

        await a.query('ROLLBACK').catch(() => {});

        if (pending) {
            await pending;
        }

        await b.query('ROLLBACK').catch(() => {});

        a.release();
        b.release();
    }
}

// ============================================================
// TEST 01: IDENTICAL CREATION REQUESTS
// ============================================================

async function identicalCreation() {

    const f = await fixture('identical-creation');

    await race(

        a => create(f, a),

        b => create(f, b),

        'COMMIT',

        async (original, resolved) => {

            assert.ok(!resolved.error, resolved.error?.message);

            assert.deepEqual(resolved.result, {
                ...original,
                replayed: true
            });

            await verifyPublication(f, original, 1);

            const state = await snapshot(f);

            assert.equal(state.profiles.length, 12);
            assert.equal(state.versions.length, 12);
            assert.equal(state.publications.length, 1);
        }
    );

    passed++;
    say('01: Concurrent identical creation replayed once');
}

// ============================================================
// TEST 02: CONFLICTING CREATION REQUESTS
// ============================================================

async function conflictingCreation() {

    const f = await fixture('conflicting-creation');

    await race(

        a => create(f, a),

        b => create(f, b, f.request, {
            ...f.payload,
            formula: 'A*B/2'
        }),

        'COMMIT',

        async (original, resolved) => {

            assert.equal(resolved.error?.code, '23505');

            await verifyPublication(f, original, 1);

            const state = await snapshot(f);

            assert.equal(state.profiles.length, 12);
            assert.equal(state.versions.length, 12);
            assert.equal(state.publications.length, 1);
        }
    );

    passed++;
    say('02: Conflicting concurrent creation rejected');
}

// ============================================================
// TEST 03: COMPETING VERSION PUBLICATIONS
// ============================================================

async function competingPublications() {

    const f = await fixture('competing-publications');

    const initial = await create(f);

    const profile = initial.profileId;

    const firstRequest = uuid();
    const secondRequest = uuid();

    const before = await snapshot(f);

    await race(

        a => publish(
            f, profile, 1, firstRequest,
            {...f.payload, formula: 'A*B/2'},
            a
        ),

        b => publish(
            f, profile, 1, secondRequest,
            {...f.payload, formula: 'A*B/3'},
            b
        ),

        'COMMIT',

        async (original, resolved) => {

            assert.equal(original.versionNumber, 2);
            assert.equal(resolved.error?.code, '40001');

            await verifyPublication(f, original, 2);

            const after = await snapshot(f);

            assert.equal(after.publications.length, 2);
            assert.equal(after.versions.length, 13);

            const prior = before.versions.find(
                v => v.profile_id === profile &&
                     v.version_number === 1
            );

            const retained = after.versions.find(
                v => v.profile_id === profile &&
                     v.version_number === 1
            );

            assert.deepEqual(retained, prior);

            const next = await publish(
                f, profile, 2, secondRequest,
                {...f.payload, formula: 'A*B/3'}
            );

            await verifyPublication(f, next, 3);
        }
    );

    passed++;
    say('03: Competing publications serialized; stale version rejected');
}

// ============================================================
// TEST 04: IDENTICAL VERSION PUBLICATION
// ============================================================

async function identicalPublication() {

    const f = await fixture('identical-publication');

    const initial = await create(f);

    const request = uuid();

    const payload = {
        ...f.payload,
        name: 'QA Revised Area Profile',
        formula: 'A*B/2'
    };

    await race(

        a => publish(
            f, initial.profileId, 1, request, payload, a
        ),

        b => publish(
            f, initial.profileId, 1, request, payload, b
        ),

        'COMMIT',

        async (original, resolved) => {

            assert.ok(!resolved.error, resolved.error?.message);

            assert.deepEqual(resolved.result, {
                ...original,
                replayed: true
            });

            await verifyPublication(f, original, 2);

            const state = await snapshot(f);

            assert.equal(state.publications.length, 2);
            assert.equal(state.versions.length, 13);
        }
    );

    passed++;
    say('04: Identical concurrent publication returned original result');
}

// ============================================================
// TEST 05: CREATION ROLLBACK RECOVERY
// ============================================================

async function rollbackRecovery() {

    const f = await fixture('rollback-recovery');

    await race(

        a => create(f, a),

        b => create(f, b),

        'ROLLBACK',

        async (abandoned, resolved) => {

            assert.ok(!resolved.error, resolved.error?.message);

            const recovered = resolved.result;

            assert.notEqual(
                recovered.profileId,
                abandoned.profileId
            );

            assert.notEqual(
                recovered.publicationId,
                abandoned.publicationId
            );

            await verifyPublication(f, recovered, 1);

            const state = await snapshot(f);

            assert.equal(state.profiles.length, 12);
            assert.equal(state.versions.length, 12);
            assert.equal(state.publications.length, 1);

            assert.ok(!state.profiles.some(
                p => p.record_id === abandoned.profileId
            ));

            assert.ok(!state.records.some(
                r => r.id === abandoned.profileId
            ));

            assert.ok(!state.versions.some(
                v => v.profile_id === abandoned.profileId
            ));

            assert.ok(!state.publications.some(
                p => p.id === abandoned.publicationId
            ));

            assert.ok(!state.audits.some(
                a => a.record_id === abandoned.profileId
            ));
        }
    );

    passed++;
    say('05: Rollback recovery without orphaned publication records');
}

// ============================================================
// AUTHORIZATION CHANGE HELPER
// ============================================================

async function changeAuthorization(f, type, c) {

    let r;

    if (type === 'session') {

        r = await c.query(`
            UPDATE public.user_sessions
            SET revoked_at=clock_timestamp()
            WHERE id=$1
              AND revoked_at IS NULL
        `, [f.session]);

    } else if (type === 'role') {

        r = await c.query(`
            UPDATE public.workspace_members
            SET role='viewer'
            WHERE workspace_id=$1
              AND user_id=$2
        `, [f.workspace, f.owner]);

    } else if (type === 'membership') {

        r = await c.query(`
            UPDATE public.workspace_members
            SET status='suspended'
            WHERE workspace_id=$1
              AND user_id=$2
        `, [f.workspace, f.owner]);

    } else {

        throw new Error('Unsupported authorization change');
    }

    assert.equal(r.rowCount, 1);

    return r;
}

// ============================================================
// TESTS 06-08: AUTHORIZATION CHANGE WINS
// ============================================================

async function authorizationWins(type, code) {

    const f = await fixture(type + '-authorization-wins');

    const initial = await create(f);
    const request = uuid();

    const payload = {
        ...f.payload,
        formula: 'A*B/2'
    };

    const before = await snapshot(f);

    await race(

        a => changeAuthorization(f, type, a),

        b => publish(
            f, initial.profileId, 1, request, payload, b
        ),

        'COMMIT',

        async (_, resolved) => {

            assert.equal(resolved.error?.code, code);

            assert.deepEqual(await snapshot(f), before);
        }
    );

    passed++;
    say(type + ' authorization change wins; no profile side effects');
}

// ============================================================
// TESTS 09-11: PUBLICATION WINS
// ============================================================

async function publicationWins(type, code) {

    const f = await fixture('publication-wins-' + type);

    const initial = await create(f);
    const request = uuid();

    const payload = {
        ...f.payload,
        formula: 'A*B/2'
    };

    await race(

        a => publish(
            f, initial.profileId, 1, request, payload, a
        ),

        b => changeAuthorization(f, type, b),

        'COMMIT',

        async (original, resolved) => {

            assert.ok(!resolved.error, resolved.error?.message);

            await verifyPublication(f, original, 2);

            const before = await snapshot(f);

            await assert.rejects(
                publish(
                    f, initial.profileId, 1, request, payload
                ),
                error => error.code === code
            );

            assert.deepEqual(await snapshot(f), before);
        }
    );

    passed++;
    say('Publication wins ' + type + ' race; later replay denied');
}

// ============================================================
// TEST 12: CROSS-WORKSPACE PROFILE ISOLATION
// ============================================================

async function workspaceIsolation() {

    const a = await fixture('workspace-isolation-a');
    const b = await fixture('workspace-isolation-b');

    const created = await create(a);

    const beforeA = await snapshot(a);
    const beforeB = await snapshot(b);

    await assert.rejects(

        publish(
            b,
            created.profileId,
            1,
            uuid(),
            b.payload
        ),

        error => error.code === '22023'
    );

    await assert.rejects(

        create(b, pool, uuid(), {
            ...b.payload,
            categoryId: a.payload.categoryId
        }),

        error => error.code === '22023'
    );

    await assert.rejects(

        create(b, pool, uuid(), {
            ...b.payload,
            outputUnitId: a.payload.outputUnitId
        }),

        error => error.code === '22023'
    );

    assert.deepEqual(await snapshot(a), beforeA);
    assert.deepEqual(await snapshot(b), beforeB);

    passed++;
    say('12: Cross-workspace profile, category and unit access denied');
}

// ============================================================
// FINAL INTEGRITY VERIFICATION
// ============================================================

async function verifyIntegrity() {

    const ids = fixtures.map(f => f.workspace);

    const continuity = (await q(`
        SELECT count(*)::int AS discrepancies
        FROM (
            SELECT
                workspace_id,
                profile_id,
                count(*) AS n,
                min(version_number) AS first_version,
                max(version_number) AS last_version
            FROM public.inventory_material_profile_versions
            WHERE workspace_id=ANY($1::uuid[])
            GROUP BY workspace_id,profile_id
        ) v
        WHERE first_version<>1
           OR n<>last_version
    `, [ids])).rows[0];

    assert.equal(continuity.discrepancies, 0);

    const history = (await q(`
        SELECT count(*)::int AS discrepancies
        FROM public.inventory_material_profile_publications p
        LEFT JOIN public.inventory_material_profile_versions v
          ON v.workspace_id=p.workspace_id
         AND v.profile_id=p.profile_id
         AND v.version_number=p.version_number
        WHERE p.workspace_id=ANY($1::uuid[])
          AND (
              v.profile_id IS NULL
              OR p.created_at IS DISTINCT FROM v.created_at
          )
    `, [ids])).rows[0];

    assert.equal(history.discrepancies, 0);

    const audits = (await q(`
        SELECT count(*)::int AS discrepancies
        FROM public.inventory_material_profile_publications p
        WHERE p.workspace_id=ANY($1::uuid[])
          AND (
              SELECT count(*)
              FROM public.opossum_audit_log a
              WHERE a.workspace_id=p.workspace_id
                AND a.record_id=p.profile_id
                AND a.new_data->>'publicationId'=p.id::text
                AND a.action IN (
                    'inventory.material_profile.created',
                    'inventory.material_profile.version_published'
                )
          )<>1
    `, [ids])).rows[0];

    assert.equal(audits.discrepancies, 0);

    const names = (await q(`
        SELECT count(*)::int AS discrepancies
        FROM public.inventory_material_profiles p
        JOIN LATERAL (
            SELECT profile_name_snapshot
            FROM public.inventory_material_profile_versions v
            WHERE v.workspace_id=p.workspace_id
              AND v.profile_id=p.record_id
            ORDER BY version_number DESC
            LIMIT 1
        ) v ON true
        WHERE p.workspace_id=ANY($1::uuid[])
          AND p.name IS DISTINCT FROM v.profile_name_snapshot
    `, [ids])).rows[0];

    assert.equal(names.discrepancies, 0);

    const gates = (await q(`
        SELECT

            (
                SELECT count(*)::int
                FROM public.inventory_post_authorizations
            ) AS stock,

            (
                SELECT count(*)::int
                FROM public.inventory_operation_authorizations
            ) AS operations,

            (
                SELECT count(*)::int
                FROM public.inventory_initialization_authorizations
            ) AS initialization,

            (
                SELECT count(*)::int
                FROM public.inventory_registration_authorizations
            ) AS registration,

            (
                SELECT count(*)::int
                FROM public.inventory_material_profile_authorizations
            ) AS publication

    `)).rows[0];

    assert.deepEqual(gates, {
        stock: 0,
        operations: 0,
        initialization: 0,
        registration: 0,
        publication: 0
    });

    assert.equal(passed, 12);
    assert.equal(blocking, 11);
    assert.equal(fixtures.length, 13);

    console.log('');
    console.log('============================================');
    console.log('PROFILE PUBLICATION CONCURRENCY RESULTS');
    console.log('============================================');
    console.log('QA workspaces:', fixtures.length);
    console.log('Scenarios passed:', passed);
    console.log('Actual lock waits observed:', blocking);
    console.log('Version continuity discrepancies:', continuity.discrepancies);
    console.log('Publication history discrepancies:', history.discrepancies);
    console.log('Publication audit discrepancies:', audits.discrepancies);
    console.log('Current profile name discrepancies:', names.discrepancies);
    console.log('Residual authorization records:', gates);
    console.log('============================================');

    say('All deterministic profile publication tests completed');
}

// ============================================================
// SECURE QA CLEANUP
// ============================================================

async function cleanup() {

    if (!verified || fixtures.length === 0) {
        return;
    }

    const owners = fixtures.map(f => f.owner);
    const sessions = fixtures.map(f => f.session);

    await q(`
        UPDATE public.user_sessions
        SET revoked_at=clock_timestamp()
        WHERE id=ANY($1::uuid[])
          AND revoked_at IS NULL
    `, [sessions]);

    await q(`
        UPDATE public.users
        SET status='disabled'
        WHERE id=ANY($1::uuid[])
    `, [owners]);

    const checks = (await q(`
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

    `, [owners, sessions])).rows[0];

    assert.deepEqual(checks, {
        active_users: 0,
        unrevoked_sessions: 0
    });

    say('All fictional QA users disabled');
    say('All fictional QA sessions revoked');

    console.log('Immutable QA history retained.');
}

// ============================================================
// MAIN EXECUTION
// ============================================================

try {

    await verifyDatabase();

    await identicalCreation();
    await conflictingCreation();
    await competingPublications();
    await identicalPublication();
    await rollbackRecovery();

    await authorizationWins('session', '28000');
    await authorizationWins('role', '42501');
    await authorizationWins('membership', '42501');

    await publicationWins('session', '28000');
    await publicationWins('role', '42501');
    await publicationWins('membership', '42501');

    await workspaceIsolation();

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

        console.error('QA cleanup failed:', error.message);

        process.exitCode = 1;
    }

    await pool.end();
}