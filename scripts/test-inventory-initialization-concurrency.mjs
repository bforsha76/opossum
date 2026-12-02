import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import pg from 'pg';
import nextEnv from '@next/env';

// ============================================================
// OPOSSUM CORE
// Migration 018 — Inventory Initialization Concurrency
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

const workspaces = Array.from(
    { length: 12 },
    () => uuid()
);

const users = {
    owner: uuid(),
    admin: uuid(),
    manager: uuid(),
    member: uuid(),
    viewer: uuid(),
    outsider: uuid()
};

const sessions = Object.fromEntries(
    Object.keys(users).map(
        role => [role, uuid()]
    )
);

const userIds = Object.values(users);

const q = (sql, args = []) =>
    pool.query(sql, args);

const say = message =>
    console.log('PASS: ' + message);

const delay = ms =>
    new Promise(resolve => setTimeout(resolve, ms));

let verified = false;


// ============================================================
// SECTION 1: SHARED TEST HELPERS
// ============================================================

function initialize(
    workspace,
    actor = 'owner',
    client = pool
) {
    return client.query(
        `SELECT public.initialize_inventory_workspace(
            $1, $2, $3
         ) AS result`,
        [
            workspace,
            users[actor],
            sessions[actor]
        ]
    ).then(r => r.rows[0].result);
}


async function expectError(
    operation,
    expectedCode
) {
    await assert.rejects(
        operation,
        error => {
            assert.equal(
                error.code,
                expectedCode,
                error.message
            );

            return true;
        }
    );
}


async function outcomes(
    promises,
    expectedSuccess,
    expectedError
) {
    const results =
        await Promise.allSettled(promises);

    const passed = results.filter(
        r => r.status === 'fulfilled'
    );

    const failed = results.filter(
        r => r.status === 'rejected'
    );

    assert.equal(
        passed.length,
        expectedSuccess
    );

    for (const result of failed) {
        assert.equal(
            result.reason.code,
            expectedError,
            result.reason.message
        );
    }

    return passed.map(r => r.value);
}


async function workspaceCounts(workspace) {

    return (
        await q(
            `SELECT
                (SELECT count(*)::int
                 FROM public.inventory_categories
                 WHERE workspace_id=$1)
                    AS categories,

                (SELECT count(*)::int
                 FROM public.inventory_units
                 WHERE workspace_id=$1)
                    AS units,

                (SELECT count(*)::int
                 FROM public.inventory_warehouses
                 WHERE workspace_id=$1)
                    AS warehouses,

                (SELECT count(*)::int
                 FROM public.inventory_locations
                 WHERE workspace_id=$1)
                    AS locations,

                (SELECT count(*)::int
                 FROM public.opossum_records
                 WHERE workspace_id=$1
                   AND module_key='inventory')
                    AS records,

                (SELECT count(*)::int
                 FROM public.inventory_material_profiles
                 WHERE workspace_id=$1)
                    AS profiles,

                (SELECT count(*)::int
                 FROM public.inventory_material_profile_versions
                 WHERE workspace_id=$1)
                    AS versions,

                (SELECT count(*)::int
                 FROM public.inventory_workspace_initializations
                 WHERE workspace_id=$1)
                    AS initializations,

                (SELECT count(*)::int
                 FROM public.opossum_audit_log
                 WHERE workspace_id=$1
                   AND module_key='inventory')
                    AS audits,

                (SELECT count(*)::int
                 FROM public.inventory_items
                 WHERE workspace_id=$1)
                    AS items,

                (SELECT count(*)::int
                 FROM public.inventory_stock_balances
                 WHERE workspace_id=$1)
                    AS balances,

                (SELECT count(*)::int
                 FROM public.inventory_stock_movements
                 WHERE workspace_id=$1)
                    AS movements,

                (SELECT count(*)::int
                 FROM public.inventory_stock_transfers
                 WHERE workspace_id=$1)
                    AS transfers,

                (SELECT count(*)::int
                 FROM public.inventory_stock_reversals
                 WHERE workspace_id=$1)
                    AS reversals,

                (SELECT count(*)::int
                 FROM public.inventory_initialization_authorizations
                 WHERE workspace_id=$1)
                    AS authorizations`,
            [workspace]
        )
    ).rows[0];
}


async function assertInitialized(workspace) {

    assert.deepEqual(
        await workspaceCounts(workspace),
        {
            categories: 11,
            units: 17,
            warehouses: 1,
            locations: 1,
            records: 11,
            profiles: 11,
            versions: 11,
            initializations: 1,
            audits: 1,
            items: 0,
            balances: 0,
            movements: 0,
            transfers: 0,
            reversals: 0,
            authorizations: 0
        }
    );

}


async function assertEmpty(workspace) {

    const counts =
        await workspaceCounts(workspace);

    for (const [key, value] of Object.entries(counts)) {

        assert.equal(
            value,
            0,
            `${key} unexpectedly contains records`
        );

    }
}


function assertSingleInitialization(replies) {

    assert.ok(replies.length > 0);

    assert.equal(
        replies.filter(
            r => r.replayed === false
        ).length,
        1
    );

    assert.equal(
        new Set(
            replies.map(r => r.initializationId)
        ).size,
        1
    );

    const original =
        replies.find(r => !r.replayed);

    for (const reply of replies) {

        assert.deepEqual(
            reply.summary,
            original.summary
        );

        assert.equal(
            reply.initializedAt,
            original.initializedAt
        );

        assert.equal(
            reply.templateVersion,
            original.templateVersion
        );

    }
}


async function waitForBlocking(
    blocker,
    waiting
) {

    const pid = (
        await waiting.query(
            'SELECT pg_backend_pid() AS pid'
        )
    ).rows[0].pid;

    return {
        pid,
        blockerPid: blocker.processID
    };
}


async function assertBlocking(
    pid,
    blockerPid
) {

    let observed = false;

    for (let i = 0; i < 100; i++) {

        const result = await q(
            `SELECT pg_blocking_pids($1)
                AS blockers`,
            [pid]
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
        'Expected database lock wait was not observed'
    );

}


// ============================================================
// SECTION 2: AUTHORIZATION RACE HELPER
// ============================================================

async function authorizationRace(
    label,
    workspace,
    updateSql,
    updateArgs,
    expectedCode
) {

    const a = await pool.connect();
    const b = await pool.connect();

    let pending;

    try {

        await a.query('BEGIN');

        await a.query(
            updateSql,
            updateArgs
        );

        const {
            pid,
            blockerPid
        } = await waitForBlocking(a, b);

        pending = initialize(
            workspace,
            'admin',
            b
        ).then(
            result => ({ result }),
            error => ({ error })
        );

        await assertBlocking(
            pid,
            blockerPid
        );

        await a.query('COMMIT');

        const result = await pending;

        assert.equal(
            result.error?.code,
            expectedCode
        );

        await assertEmpty(workspace);

        say(label + ' — actual blocking observed');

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


// ============================================================
// SECTION 3: MAIN TEST EXECUTION
// ============================================================

try {

    // ========================================================
    // TEST 01: DATABASE SAFETY VERIFICATION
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
             WHERE version='018'`
        )
    ).rows[0];

    assert.equal(migration.n, 1);

    verified = true;

    say(
        'Isolated database and Migration 018 verified'
    );


    // ========================================================
    // TEST 02: CREATE FICTIONAL FIXTURES
    // ========================================================

    const c = await pool.connect();

    try {

        await c.query('BEGIN');

        for (const workspace of workspaces) {

            await c.query(
                `INSERT INTO public.workspaces(
                    id, name, slug
                 )
                 VALUES($1,$2,$3)`,
                [
                    workspace,
                    'Inventory 018 Concurrency QA',
                    'inv018-concurrency-' + workspace
                ]
            );

        }

        for (const role of Object.keys(users)) {

            await c.query(
                `INSERT INTO public.users(
                    id, email, display_name
                 )
                 VALUES($1,$2,$3)`,
                [
                    users[role],
                    users[role] + '@example.invalid',
                    'QA 018 ' + role
                ]
            );

            await c.query(
                `INSERT INTO public.user_sessions(
                    id,
                    user_id,
                    token_hash,
                    expires_at
                 )
                 VALUES(
                    $1,$2,$3,
                    clock_timestamp()+interval '1 hour'
                 )`,
                [
                    sessions[role],
                    users[role],
                    createHash('sha256')
                        .update(uuid())
                        .digest('hex')
                ]
            );

        }

        for (const workspace of workspaces) {

            for (const role of [
                'owner',
                'admin',
                'manager',
                'member',
                'viewer'
            ]) {

                await c.query(
                    `INSERT INTO public.workspace_members(
                        workspace_id,
                        user_id,
                        role
                     )
                     VALUES($1,$2,$3)`,
                    [
                        workspace,
                        users[role],
                        role
                    ]
                );

            }
        }

        await c.query(
            `INSERT INTO public.workspace_members(
                workspace_id,
                user_id,
                role
             )
             VALUES($1,$2,'owner')`,
            [
                workspaces[11],
                users.outsider
            ]
        );

        await c.query('COMMIT');

    } catch (error) {

        await c.query('ROLLBACK');

        throw error;

    } finally {

        c.release();

    }

    console.log(
        'QA workspace IDs:',
        workspaces
    );

    say('Fictional workspaces and users created');


    // ========================================================
    // TEST 03: TWENTY SIMULTANEOUS INITIALIZATIONS
    // ========================================================

    const firstReplies = await outcomes(
        Array.from(
            { length: 20 },
            () => initialize(workspaces[0])
        ),
        20
    );

    assertSingleInitialization(firstReplies);

    await assertInitialized(workspaces[0]);

    say(
        '20 simultaneous requests produced exactly one initialization'
    );


    // ========================================================
    // TEST 04: CONCURRENT OWNER AND ADMIN REQUESTS
    // ========================================================

    const mixedReplies = await outcomes(
        Array.from(
            { length: 20 },
            (_, i) => initialize(
                workspaces[1],
                i % 2 === 0 ? 'owner' : 'admin'
            )
        ),
        20
    );

    assertSingleInitialization(mixedReplies);

    await assertInitialized(workspaces[1]);

    say(
        'Concurrent owners and administrators received one shared initialization'
    );


    // ========================================================
    // TEST 05: INDEPENDENT WORKSPACE INITIALIZATION
    // ========================================================

    const independentReplies = await outcomes(
        [
            initialize(workspaces[2], 'owner'),
            initialize(workspaces[3], 'admin'),
            initialize(workspaces[4], 'owner')
        ],
        3
    );

    assert.equal(
        new Set(
            independentReplies.map(
                r => r.initializationId
            )
        ).size,
        3
    );

    assert.ok(
        independentReplies.every(
            r => r.replayed === false
        )
    );

    for (const workspace of workspaces.slice(2, 5)) {

        await assertInitialized(workspace);

    }

    say(
        'Independent workspaces initialized concurrently without shared identities'
    );


    // ========================================================
    // TEST 06: CONCURRENT UNAUTHORIZED REQUESTS
    // ========================================================

    await outcomes(
        [
            initialize(workspaces[5], 'manager'),
            initialize(workspaces[5], 'member'),
            initialize(workspaces[5], 'viewer'),
            initialize(workspaces[5], 'outsider')
        ],
        0,
        '42501'
    );

    await assertEmpty(workspaces[5]);

    say(
        'All concurrent unauthorized initialization requests rejected'
    );


    // ========================================================
    // TEST 07: SESSION REVOCATION RACE
    // ========================================================

    await authorizationRace(
        'Session revocation wins',
        workspaces[6],

        `UPDATE public.user_sessions
         SET revoked_at=clock_timestamp()
         WHERE id=$1`,

        [sessions.admin],

        '28000'
    );

    await q(
        `UPDATE public.user_sessions
         SET revoked_at=NULL
         WHERE id=$1`,
        [sessions.admin]
    );


    // ========================================================
    // TEST 08: MEMBERSHIP SUSPENSION RACE
    // ========================================================

    await authorizationRace(
        'Membership suspension wins',
        workspaces[7],

        `UPDATE public.workspace_members
         SET status='suspended'
         WHERE workspace_id=$1
           AND user_id=$2`,

        [
            workspaces[7],
            users.admin
        ],

        '42501'
    );

    await q(
        `UPDATE public.workspace_members
         SET status='active'
         WHERE workspace_id=$1
           AND user_id=$2`,
        [
            workspaces[7],
            users.admin
        ]
    );


    // ========================================================
    // TEST 09: ADMINISTRATIVE ROLE DOWNGRADE RACE
    // ========================================================

    await authorizationRace(
        'Administrative role downgrade wins',
        workspaces[8],

        `UPDATE public.workspace_members
         SET role='member'
         WHERE workspace_id=$1
           AND user_id=$2`,

        [
            workspaces[8],
            users.admin
        ],

        '42501'
    );

    await q(
        `UPDATE public.workspace_members
         SET role='admin'
         WHERE workspace_id=$1
           AND user_id=$2`,
        [
            workspaces[8],
            users.admin
        ]
    );


    // ========================================================
    // TEST 10: INITIALIZATION ROLLBACK AND CONCURRENT RETRY
    // ========================================================

    {

        const a = await pool.connect();
        const b = await pool.connect();

        let pending;

        try {

            await a.query('BEGIN');

            const first = await initialize(
                workspaces[9],
                'owner',
                a
            );

            assert.equal(
                first.replayed,
                false
            );

            const {
                pid,
                blockerPid
            } = await waitForBlocking(a, b);

            pending = initialize(
                workspaces[9],
                'admin',
                b
            ).then(
                result => ({ result }),
                error => ({ error })
            );

            await assertBlocking(
                pid,
                blockerPid
            );

            await a.query('ROLLBACK');

            const retry = await pending;

            assert.ok(
                !retry.error,
                retry.error?.message
            );

            assert.equal(
                retry.result.replayed,
                false
            );

            assert.notEqual(
                first.initializationId,
                retry.result.initializationId
            );

            await assertInitialized(workspaces[9]);

            say(
                'Concurrent retry succeeded after original transaction rollback'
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
    // TEST 11: REPEATABLE READ ISOLATION
    // ========================================================

    {

        const a = await pool.connect();
        const b = await pool.connect();

        let pending;

        try {

            await a.query(
                'BEGIN ISOLATION LEVEL REPEATABLE READ'
            );

            await b.query(
                'BEGIN ISOLATION LEVEL REPEATABLE READ'
            );

            // Establish the original snapshot before
            // the first initialization commits.

            await b.query(
                `SELECT count(*)
                 FROM public.inventory_workspace_initializations
                 WHERE workspace_id=$1`,
                [workspaces[10]]
            );

            const first = await initialize(
                workspaces[10],
                'owner',
                a
            );

            assert.equal(
                first.replayed,
                false
            );

            const {
                pid,
                blockerPid
            } = await waitForBlocking(a, b);

            pending = initialize(
                workspaces[10],
                'admin',
                b
            ).then(
                result => ({ result }),
                error => ({ error })
            );

            await assertBlocking(
                pid,
                blockerPid
            );

            await a.query('COMMIT');

            const second = await pending;

            // A stale transaction snapshot must not
            // produce a duplicate committed initialization.

            if (second.error) {

                assert.ok(
                    ['40001', '23505'].includes(
                        second.error.code
                    ),
                    second.error.message
                );

                await b.query('ROLLBACK');

            } else {

                assert.equal(
                    second.result.replayed,
                    true
                );

                assert.equal(
                    second.result.initializationId,
                    first.initializationId
                );

                await b.query('COMMIT');

            }

            // A fresh transaction must return the
            // original successful initialization.

            const replay = await initialize(
                workspaces[10],
                'admin'
            );

            assert.equal(
                replay.replayed,
                true
            );

            assert.equal(
                replay.initializationId,
                first.initializationId
            );

            await assertInitialized(workspaces[10]);

            say(
                'REPEATABLE READ prevented duplicate committed initialization'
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


    // ========================================================
    // TEST 12: SERIALIZABLE ISOLATION
    // ========================================================

    {

        const a = await pool.connect();
        const b = await pool.connect();

        let pending;

        try {

            await a.query(
                'BEGIN ISOLATION LEVEL SERIALIZABLE'
            );

            await b.query(
                'BEGIN ISOLATION LEVEL SERIALIZABLE'
            );

            await b.query(
                `SELECT count(*)
                 FROM public.inventory_workspace_initializations
                 WHERE workspace_id=$1`,
                [workspaces[11]]
            );

            const first = await initialize(
                workspaces[11],
                'owner',
                a
            );

            assert.equal(
                first.replayed,
                false
            );

            const {
                pid,
                blockerPid
            } = await waitForBlocking(a, b);

            pending = initialize(
                workspaces[11],
                'admin',
                b
            ).then(
                result => ({ result }),
                error => ({ error })
            );

            await assertBlocking(
                pid,
                blockerPid
            );

            await a.query('COMMIT');

            const second = await pending;

            if (second.error) {

                assert.ok(
                    ['40001', '23505'].includes(
                        second.error.code
                    ),
                    second.error.message
                );

                await b.query('ROLLBACK');

            } else {

                assert.equal(
                    second.result.replayed,
                    true
                );

                assert.equal(
                    second.result.initializationId,
                    first.initializationId
                );

                try {

                    await b.query('COMMIT');

                } catch (error) {

                    assert.equal(
                        error.code,
                        '40001'
                    );

                    await b.query('ROLLBACK');

                }

            }

            const replay = await initialize(
                workspaces[11],
                'admin'
            );

            assert.equal(
                replay.replayed,
                true
            );

            assert.equal(
                replay.initializationId,
                first.initializationId
            );

            await assertInitialized(workspaces[11]);

            say(
                'SERIALIZABLE isolation prevented duplicate committed initialization'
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


    // ========================================================
    // TEST 13: DIRECT HISTORY INSERTION PROTECTION
    // ========================================================

    await expectError(
        q(
            `INSERT INTO public.inventory_workspace_initializations(
                workspace_id,
                initialization_id,
                template_version,
                initialized_by,
                initialization_summary
             )
             VALUES($1,$2,1,$3,'{}'::jsonb)`,
            [
                workspaces[5],
                uuid(),
                users.owner
            ]
        ),
        '55000'
    );

    await assertEmpty(workspaces[5]);

    say(
        'Direct unauthorized history insertion rejected'
    );


    // ========================================================
    // TEST 14: FINAL WORKSPACE RECONCILIATION
    // ========================================================

    const initializedIndexes = [
        0, 1, 2, 3, 4, 9, 10, 11
    ];

    const untouchedIndexes = [
        5, 6, 7, 8
    ];

    for (const index of initializedIndexes) {

        await assertInitialized(
            workspaces[index]
        );

    }

    for (const index of untouchedIndexes) {

        await assertEmpty(
            workspaces[index]
        );

    }

    say(
        'Eight initialized and four untouched workspaces reconciled'
    );


    // ========================================================
    // TEST 15: PROFILE DEPENDENCY INTEGRITY
    // ========================================================

    const dependencyCheck = (
        await q(
            `SELECT count(*)::int AS discrepancies
             FROM public.inventory_material_profile_versions v

             JOIN public.inventory_categories c
               ON c.id=v.category_id

             JOIN public.inventory_units u
               ON u.id=v.output_unit_id

             JOIN public.inventory_material_profiles p
               ON p.record_id=v.profile_id

             WHERE v.workspace_id=ANY($1::uuid[])
               AND (
                   c.workspace_id<>v.workspace_id
                   OR u.workspace_id<>v.workspace_id
                   OR p.workspace_id<>v.workspace_id
               )`,
            [workspaces]
        )
    ).rows[0];

    assert.equal(
        dependencyCheck.discrepancies,
        0
    );

    say(
        'All material profile dependencies remain workspace-isolated'
    );


    // ========================================================
    // TEST 16: DEFAULT TEMPLATE RECONCILIATION
    // ========================================================

    const templateCheck = (
        await q(
            `SELECT count(*)::int AS discrepancies

             FROM public.inventory_material_profiles p

             JOIN public.inventory_material_profile_versions v
               ON v.workspace_id=p.workspace_id
              AND v.profile_id=p.record_id
              AND v.version_number=1

             JOIN public.inventory_categories c
               ON c.workspace_id=v.workspace_id
              AND c.id=v.category_id

             JOIN public.inventory_units u
               ON u.workspace_id=v.workspace_id
              AND u.id=v.output_unit_id

             LEFT JOIN public.inventory_default_material_templates() t
               ON t.template_key=p.template_key

             WHERE p.workspace_id=ANY($1::uuid[])
               AND (
                   t.template_key IS NULL
                   OR p.name IS DISTINCT FROM t.profile_name
                   OR v.formula IS DISTINCT FROM t.formula
                   OR v.field_definitions
                       IS DISTINCT FROM t.field_definitions
                   OR c.name IS DISTINCT FROM t.category_name
                   OR u.code IS DISTINCT FROM t.unit_code
               )`,
            [workspaces]
        )
    ).rows[0];

    assert.equal(
        templateCheck.discrepancies,
        0
    );

    say(
        'All generated material profiles match their default templates'
    );


    // ========================================================
    // TEST 17: INITIALIZATION AUDIT RECONCILIATION
    // ========================================================

    const auditCheck = (
        await q(
            `SELECT count(*)::int AS discrepancies

             FROM public.inventory_workspace_initializations i

             WHERE i.workspace_id=ANY($1::uuid[])

               AND (
                   SELECT count(*)
                   FROM public.opossum_audit_log a

                   WHERE a.workspace_id=i.workspace_id
                     AND a.module_key='inventory'
                     AND a.action='inventory.workspace.initialized'
                     AND a.actor_user_id=i.initialized_by
                     AND a.new_data->>'initialization_id'
                         =i.initialization_id::text
                     AND a.new_data->'summary'
                         =i.initialization_summary
               ) <> 1`,
            [workspaces]
        )
    ).rows[0];

    assert.equal(
        auditCheck.discrepancies,
        0
    );

    say(
        'Every initialization has exactly one matching audit record'
    );


    // ========================================================
    // TEST 18: AUTHORIZATION CLEANUP
    // ========================================================

    const authorizations = (
        await q(
            `SELECT
                (SELECT count(*)::int
                 FROM public.inventory_initialization_authorizations)
                    AS initialization_gates,

                (SELECT count(*)::int
                 FROM public.inventory_post_authorizations)
                    AS stock_gates,

                (SELECT count(*)::int
                 FROM public.inventory_operation_authorizations)
                    AS operation_gates`
        )
    ).rows[0];

    assert.deepEqual(
        authorizations,
        {
            initialization_gates: 0,
            stock_gates: 0,
            operation_gates: 0
        }
    );

    say(
        'All transaction authorization tables are empty'
    );


    // ========================================================
    // SECTION 4: FINAL RESULTS
    // ========================================================

    const totals = {};

    for (const workspace of workspaces) {

        const counts =
            await workspaceCounts(workspace);

        for (const [key, value] of Object.entries(counts)) {

            totals[key] =
                (totals[key] ?? 0) + value;

        }

    }

    assert.deepEqual(totals, {
        categories: 88,
        units: 136,
        warehouses: 8,
        locations: 8,
        records: 88,
        profiles: 88,
        versions: 88,
        initializations: 8,
        audits: 8,
        items: 0,
        balances: 0,
        movements: 0,
        transfers: 0,
        reversals: 0,
        authorizations: 0
    });

    console.log('');
    console.log('==========================================');
    console.log('MIGRATION 018 CONCURRENCY RESULTS');
    console.log('==========================================');

    console.log(totals);

    console.log('Initialized workspaces: 8');
    console.log('Untouched workspaces: 4');
    console.log('Dependency discrepancies: 0');
    console.log('Template discrepancies: 0');
    console.log('Audit discrepancies: 0');
    console.log('Residual authorizations: 0');

    console.log('==========================================');

    say(
        'All Migration 018 concurrency tests completed'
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
    // SECTION 5: SECURE QA CLEANUP
    // ========================================================

    try {

        if (verified) {

            await q(
                `UPDATE public.user_sessions
                 SET revoked_at=clock_timestamp()
                 WHERE user_id=ANY($1::uuid[])`,
                [userIds]
            );

            await q(
                `UPDATE public.users
                 SET status='disabled'
                 WHERE id=ANY($1::uuid[])`,
                [userIds]
            );

            console.log(
                'QA sessions revoked and users disabled.'
            );

            console.log(
                'Immutable initialization history retained.'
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
