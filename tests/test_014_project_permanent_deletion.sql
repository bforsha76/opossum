-- OPOSSUM CORE - Migration 014 initial and extended rollback-only regression.
-- Run with psql -f in a fresh local development connection. Never COMMIT.
-- The QA viewer is enabled only inside this uncommitted test transaction.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $test$
DECLARE
    w CONSTANT uuid := '2203c8c2-0839-4c11-88f7-bfc08ac0f418';
    owner_id uuid;
    viewer_id uuid;
    p uuid;
    empty_p uuid;
    task_p uuid;
    notification_p uuid;
    task_id uuid;
    notification_id uuid;
    ref text;
    result jsonb;
    snapshot jsonb;
    constraint_name_found text;
    i integer;
BEGIN
    IF current_database() <> 'opossum_dev'
       OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet THEN
        RAISE EXCEPTION 'Local development database required.';
    END IF;
    IF to_regprocedure('public.permanently_delete_archived_project(uuid,uuid,uuid,text)') IS NULL THEN
        RAISE EXCEPTION 'Migration 014 deletion function is missing.';
    END IF;
    SELECT wm.user_id INTO STRICT owner_id
    FROM public.workspace_members wm JOIN public.users u ON u.id = wm.user_id
    JOIN public.workspaces ws ON ws.id = wm.workspace_id
    WHERE wm.workspace_id = w AND wm.user_id = '40acbf37-1e97-4930-9db3-72502c978f69'
      AND wm.role = 'owner' AND wm.status = 'active'
      AND u.status = 'active' AND ws.status = 'active';
    SELECT wm.user_id INTO STRICT viewer_id
    FROM public.workspace_members wm JOIN public.users u ON u.id = wm.user_id
    WHERE wm.workspace_id = w AND wm.role = 'viewer' AND wm.status = 'suspended'
      AND u.email = 'qa-lifecycle-roles@example.invalid' AND u.status = 'disabled';
    IF EXISTS (SELECT 1 FROM public.user_sessions s WHERE s.user_id = viewer_id
               AND s.revoked_at IS NULL AND s.expires_at > clock_timestamp()) THEN
        RAISE EXCEPTION 'QA account must have no active sessions.';
    END IF;
    -- No other connection can see this temporary activation. Rollback restores both rows.
    UPDATE public.users SET status = 'active' WHERE id = viewer_id AND status = 'disabled';
    IF NOT FOUND THEN RAISE EXCEPTION 'QA account state changed.'; END IF;
    UPDATE public.workspace_members SET status = 'active', updated_at = now()
    WHERE workspace_id = w AND user_id = viewer_id AND role = 'viewer' AND status = 'suspended';
    IF NOT FOUND THEN RAISE EXCEPTION 'QA membership state changed.'; END IF;
    RAISE NOTICE 'PASS: Local database, deletion function and test identities verified.';

    -- All project records below are newly created in this transaction.
    FOR i IN 1..3 LOOP
        INSERT INTO public.opossum_records (workspace_id, module_key, record_type, created_by)
        VALUES (w, 'projects', 'project', owner_id) RETURNING id INTO p;
        INSERT INTO public.projects (record_id, workspace_id, reference_number, name, owner_user_id, project_value)
        VALUES (p, w, 'QA-' || left(replace(p::text, '-', ''), 27),
                'Temporary purge regression fixture ' || i, owner_id, 12500.75);
        IF i = 1 THEN empty_p := p;
        ELSIF i = 2 THEN task_p := p;
        ELSE notification_p := p;
        END IF;
    END LOOP;
    SELECT reference_number INTO STRICT ref FROM public.projects WHERE record_id = empty_p AND workspace_id = w;
    IF NOT EXISTS (SELECT 1 FROM public.project_members WHERE workspace_id = w AND project_record_id = empty_p AND user_id = owner_id) THEN
        RAISE EXCEPTION 'FAIL: Expected automatic project membership missing.';
    END IF;

    result := public.permanently_delete_archived_project(w, empty_p, owner_id, ref);
    IF result->>'status' IS DISTINCT FROM 'not_archived' THEN RAISE EXCEPTION 'FAIL: Active project: %', result; END IF;
    RAISE NOTICE 'PASS: Active project deletion refused.';

    INSERT INTO public.opossum_records (workspace_id, module_key, record_type, created_by)
    VALUES (w, 'projects', 'task', owner_id) RETURNING id INTO task_id;
    INSERT INTO public.tasks (record_id, workspace_id, reference_number, project_record_id, title)
    VALUES (task_id, w, 'QA-' || left(replace(task_id::text, '-', ''), 27), task_p, 'Temporary protected task');

    INSERT INTO public.opossum_notifications (workspace_id, created_by, module_key, category, priority, title, message, related_record_id)
    VALUES (w, owner_id, 'projects', 'project', 'informational', 'Temporary QA notification', 'Protected reference test', notification_p)
    RETURNING id INTO notification_id;

    UPDATE public.opossum_records SET lifecycle_status = 'archived', archived_at = now(), updated_at = now()
    WHERE workspace_id = w AND id IN (empty_p, task_p, notification_p);

    result := public.permanently_delete_archived_project(w, empty_p, viewer_id, ref);
    IF result->>'status' IS DISTINCT FROM 'forbidden' THEN RAISE EXCEPTION 'FAIL: Viewer deletion: %', result; END IF;
    RAISE NOTICE 'PASS: Viewer cannot delete an archived project.';
    result := public.permanently_delete_archived_project(w, empty_p, owner_id, ref || ' ');
    IF result->>'status' IS DISTINCT FROM 'confirmation_mismatch' THEN RAISE EXCEPTION 'FAIL: Confirmation: %', result; END IF;
    RAISE NOTICE 'PASS: Non-exact reference refused.';

    BEGIN
        DELETE FROM public.project_members WHERE workspace_id = w AND project_record_id = empty_p;
        RAISE EXCEPTION 'FAIL: Direct archived membership deletion succeeded.';
    EXCEPTION WHEN SQLSTATE '55000' THEN
        GET STACKED DIAGNOSTICS constraint_name_found = CONSTRAINT_NAME;
        IF constraint_name_found IS DISTINCT FROM 'opossum_project_lifecycle_write_guard' THEN RAISE; END IF;
    END;
    BEGIN
        DELETE FROM public.projects WHERE workspace_id = w AND record_id = empty_p;
        RAISE EXCEPTION 'FAIL: Direct archived project deletion succeeded.';
    EXCEPTION WHEN SQLSTATE '55000' THEN
        GET STACKED DIAGNOSTICS constraint_name_found = CONSTRAINT_NAME;
        IF constraint_name_found IS DISTINCT FROM 'opossum_project_lifecycle_write_guard' THEN RAISE; END IF;
    END;
    RAISE NOTICE 'PASS: Direct archived project and membership deletion remain guarded.';

    SELECT reference_number INTO STRICT ref FROM public.projects WHERE workspace_id = w AND record_id = task_p;
    result := public.permanently_delete_archived_project(w, task_p, owner_id, ref);
    IF result->>'status' IS DISTINCT FROM 'dependencies_exist' OR NOT COALESCE((result->'blockers') ? 'tasks', false)
       OR NOT EXISTS (SELECT 1 FROM public.tasks WHERE workspace_id = w AND record_id = task_id) THEN
        RAISE EXCEPTION 'FAIL: Task protection: %', result;
    END IF;
    RAISE NOTICE 'PASS: Linked task blocks deletion and remains intact.';

    SELECT reference_number INTO STRICT ref FROM public.projects WHERE workspace_id = w AND record_id = notification_p;
    result := public.permanently_delete_archived_project(w, notification_p, owner_id, ref);
    IF result->>'status' IS DISTINCT FROM 'dependencies_exist' OR NOT COALESCE((result->'blockers') ? 'notifications', false)
       OR NOT EXISTS (SELECT 1 FROM public.opossum_notifications WHERE workspace_id = w AND id = notification_id) THEN
        RAISE EXCEPTION 'FAIL: Notification protection: %', result;
    END IF;
    RAISE NOTICE 'PASS: Linked notification blocks deletion and remains intact.';

    IF EXISTS (SELECT 1 FROM public.opossum_audit_log WHERE workspace_id = w AND record_id IN (empty_p, task_p, notification_p) AND action = 'record.permanently_deleted') THEN
        RAISE EXCEPTION 'FAIL: Refused deletion produced a success audit.';
    END IF;
    SELECT reference_number INTO STRICT ref FROM public.projects WHERE workspace_id = w AND record_id = empty_p;
    result := public.permanently_delete_archived_project(w, empty_p, owner_id, ref);
    IF result->>'status' IS DISTINCT FROM 'deleted' THEN RAISE EXCEPTION 'FAIL: Allowed purge: %', result; END IF;
    IF EXISTS (SELECT 1 FROM public.opossum_records WHERE workspace_id = w AND id = empty_p)
       OR EXISTS (SELECT 1 FROM public.projects WHERE workspace_id = w AND record_id = empty_p)
       OR EXISTS (SELECT 1 FROM public.project_members WHERE workspace_id = w AND project_record_id = empty_p) THEN
        RAISE EXCEPTION 'FAIL: Purged project rows remain.';
    END IF;
    RAISE NOTICE 'PASS: Owner permanently deletes only eligible archived project.';

    SELECT previous_data INTO STRICT snapshot FROM public.opossum_audit_log
    WHERE workspace_id = w AND record_id = empty_p AND actor_user_id = owner_id AND action = 'record.permanently_deleted';
    IF snapshot->>'lifecycle_status' IS DISTINCT FROM 'archived'
       OR snapshot#>>'{project,reference_number}' IS DISTINCT FROM ref
       OR (snapshot#>>'{project,project_value}')::numeric IS DISTINCT FROM 12500.75::numeric
       OR NOT COALESCE(snapshot->'project_members' @> jsonb_build_array(jsonb_build_object('user_id', owner_id)), false) THEN
        RAISE EXCEPTION 'FAIL: Audit snapshot incomplete.';
    END IF;
    RAISE NOTICE 'PASS: Deletion audit retains actor, reference, value and membership.';
    result := public.permanently_delete_archived_project(w, empty_p, owner_id, ref);
    IF result->>'status' IS DISTINCT FROM 'not_found' THEN RAISE EXCEPTION 'FAIL: Repeated deletion: %', result; END IF;
    IF EXISTS (SELECT 1 FROM public.project_purge_authorizations WHERE workspace_id = w AND project_record_id IN (empty_p, task_p, notification_p)) THEN
        RAISE EXCEPTION 'FAIL: Purge authorization was not cleared.';
    END IF;
    IF (SELECT count(*) FROM public.projects WHERE workspace_id = w AND record_id IN (task_p, notification_p)) <> 2
       OR (SELECT count(*) FROM public.opossum_records WHERE workspace_id = w AND id IN (task_p, notification_p) AND lifecycle_status = 'archived') <> 2 THEN
        RAISE EXCEPTION 'FAIL: Blocked projects were modified.';
    END IF;
    BEGIN
        INSERT INTO public.opossum_notifications (workspace_id, category, priority, title, message, related_record_id)
        VALUES (w, 'project', 'informational', 'Temporary invalid reference', 'FK regression', empty_p);
        RAISE EXCEPTION 'FAIL: Notification accepted deleted record reference.';
    EXCEPTION WHEN foreign_key_violation THEN
        GET STACKED DIAGNOSTICS constraint_name_found = CONSTRAINT_NAME;
        IF constraint_name_found IS DISTINCT FROM 'notifications_related_central_record_fk' THEN RAISE; END IF;
    END;
    RAISE NOTICE 'PASS: Repeated purge refused, authorization cleared, blocked projects preserved, notification FK enforced.';
    RAISE NOTICE 'ALL INITIAL MIGRATION 014 REGRESSION TESTS PASSED.';
END;
$test$;

-- Extended coverage: each dependency is isolated, then combined in one fixture.
DO $extended$
DECLARE
    w CONSTANT uuid := '2203c8c2-0839-4c11-88f7-bfc08ac0f418';
    owner_id CONSTANT uuid := '40acbf37-1e97-4930-9db3-72502c978f69';
    fixture_ids uuid[] := ARRAY[]::uuid[];
    central_ids uuid[];
    p uuid;
    k uuid;
    m uuid;
    t uuid;
    milestone_ids uuid[] := ARRAY[]::uuid[];
    ref text;
    result jsonb;
    expected text[];
    test_label text;
    found_constraint text;
    before_state jsonb;
    observed_state jsonb;
    i integer;
    phase integer;
BEGIN
    IF current_database() <> 'opossum_dev'
       OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet THEN
        RAISE EXCEPTION 'Local development database required.';
    END IF;

    FOR i IN 1..5 LOOP
        INSERT INTO public.opossum_records (workspace_id, module_key, record_type, created_by)
        VALUES (w, 'projects', 'project', owner_id) RETURNING id INTO p;
        INSERT INTO public.projects (record_id, workspace_id, reference_number, name, owner_user_id, project_value)
        VALUES (p, w, 'QA-' || left(replace(p::text, '-', ''), 27),
                'Temporary extended purge fixture ' || i, owner_id, 9876.54);
        fixture_ids := array_append(fixture_ids, p);
    END LOOP;

    INSERT INTO public.opossum_records (workspace_id, module_key, record_type, created_by)
    VALUES (w, 'knowledge', 'knowledge', owner_id) RETURNING id INTO k;
    INSERT INTO public.knowledge_records (record_id, workspace_id, title)
    VALUES (k, w, 'Temporary protected knowledge record');

    -- A project UUID cannot be used as a knowledge record's own central ID.
    BEGIN
        INSERT INTO public.knowledge_records (record_id, workspace_id, title)
        VALUES (fixture_ids[1], w, 'Invalid direct project association');
        RAISE EXCEPTION 'FAIL: Knowledge row accepted project central ID.';
    EXCEPTION WHEN foreign_key_violation THEN
        GET STACKED DIAGNOSTICS found_constraint = CONSTRAINT_NAME;
        IF found_constraint IS DISTINCT FROM 'knowledge_records_central_fk' THEN RAISE; END IF;
    END;
    BEGIN
        INSERT INTO public.knowledge_records (record_id, workspace_id, module_key, record_type, title)
        VALUES (fixture_ids[1], w, 'projects', 'project', 'Invalid knowledge type');
        RAISE EXCEPTION 'FAIL: Knowledge row accepted project module/type.';
    EXCEPTION WHEN check_violation THEN
        GET STACKED DIAGNOSTICS found_constraint = CONSTRAINT_NAME;
        IF found_constraint NOT IN ('knowledge_records_module_key_check', 'knowledge_records_record_type_check')
           OR found_constraint IS NULL THEN RAISE; END IF;
    END;
    RAISE NOTICE 'PASS: Direct project/knowledge identity rejected by FK and type checks.';

    -- Completed milestones, including one in the combined fixture.
    FOREACH p IN ARRAY ARRAY[fixture_ids[1], fixture_ids[5]] LOOP
        INSERT INTO public.opossum_records (workspace_id, module_key, record_type, created_by)
        VALUES (w, 'projects', 'milestone', owner_id) RETURNING id INTO m;
        INSERT INTO public.project_milestones
            (record_id, workspace_id, project_record_id, reference_number, name, status, completed_at)
        VALUES (m, w, p, 'QA-' || left(replace(m::text, '-', ''), 27),
                'Temporary completed milestone', 'completed', now());
        milestone_ids := array_append(milestone_ids, m);
    END LOOP;

    -- Test both relationship directions independently and together.
    INSERT INTO public.opossum_relationships
        (workspace_id, source_record_id, target_record_id, relationship_type)
    VALUES (w, k, fixture_ids[2], 'qa_purge_test'),
           (w, fixture_ids[3], k, 'qa_purge_test'),
           (w, k, fixture_ids[5], 'qa_purge_test'),
           (w, fixture_ids[5], k, 'qa_purge_test');

    INSERT INTO public.legacy_record_mappings
        (workspace_id, source_system, module_key, record_type, legacy_id, record_id)
    VALUES (w, 'qa_purge_regression', 'projects', 'project', fixture_ids[4]::text, fixture_ids[4]),
           (w, 'qa_purge_regression', 'projects', 'project', fixture_ids[5]::text, fixture_ids[5]);

    INSERT INTO public.opossum_records (workspace_id, module_key, record_type, created_by)
    VALUES (w, 'projects', 'task', owner_id) RETURNING id INTO t;
    INSERT INTO public.tasks (record_id, workspace_id, reference_number, project_record_id, title)
    VALUES (t, w, 'QA-' || left(replace(t::text, '-', ''), 27), fixture_ids[5], 'Temporary protected task');
    INSERT INTO public.project_milestone_tasks (workspace_id, project_record_id, milestone_record_id, task_record_id)
    VALUES (w, fixture_ids[5], milestone_ids[2], t);
    INSERT INTO public.opossum_notifications (workspace_id, created_by, module_key, category, priority, title, message, related_record_id)
    VALUES (w, owner_id, 'projects', 'project', 'informational', 'Temporary combined QA notification', 'Protected reference test', fixture_ids[5]);

    central_ids := fixture_ids || milestone_ids || ARRAY[t, k];
    -- Archive the parent projects and one child record; the guard must not ignore archived children.
    UPDATE public.opossum_records SET lifecycle_status = 'archived', archived_at = now(), updated_at = now()
    WHERE workspace_id = w AND id = ANY(fixture_ids || ARRAY[t]);

    IF (SELECT count(*) FROM public.projects WHERE workspace_id = w AND record_id = ANY(fixture_ids)) <> 5
       OR (SELECT count(*) FROM public.opossum_records WHERE workspace_id = w AND id = ANY(fixture_ids) AND lifecycle_status = 'archived') <> 5
       OR (SELECT count(*) FROM public.project_members WHERE workspace_id = w AND project_record_id = ANY(fixture_ids) AND user_id = owner_id) <> 5
       OR (SELECT count(*) FROM public.project_milestones WHERE workspace_id = w AND record_id = ANY(milestone_ids) AND status = 'completed') <> 2
       OR (SELECT count(*) FROM public.opossum_relationships WHERE workspace_id = w AND (source_record_id = ANY(fixture_ids) OR target_record_id = ANY(fixture_ids))) <> 4
       OR (SELECT count(*) FROM public.legacy_record_mappings WHERE workspace_id = w AND record_id = ANY(fixture_ids)) <> 2
       OR NOT EXISTS (SELECT 1 FROM public.knowledge_records WHERE workspace_id = w AND record_id = k)
       OR NOT EXISTS (SELECT 1 FROM public.tasks WHERE workspace_id = w AND record_id = t AND project_record_id = fixture_ids[5])
       OR NOT EXISTS (SELECT 1 FROM public.project_milestone_tasks WHERE workspace_id = w AND project_record_id = fixture_ids[5] AND milestone_record_id = milestone_ids[2] AND task_record_id = t)
       OR NOT EXISTS (SELECT 1 FROM public.opossum_notifications WHERE workspace_id = w AND related_record_id = fixture_ids[5]) THEN
        RAISE EXCEPTION 'FAIL: Extended fixtures are incomplete.';
    END IF;

    -- Compare complete fixture row snapshots, not only counts, before and after refused purges.
    FOR phase IN 1..2 LOOP
        SELECT jsonb_build_object(
            'central', (SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM public.opossum_records r WHERE r.workspace_id = w AND r.id = ANY(central_ids)),
            'projects', (SELECT jsonb_agg(to_jsonb(r) ORDER BY r.record_id) FROM public.projects r WHERE r.workspace_id = w AND r.record_id = ANY(fixture_ids)),
            'members', (SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM public.project_members r WHERE r.workspace_id = w AND r.project_record_id = ANY(fixture_ids)),
            'milestones', (SELECT jsonb_agg(to_jsonb(r) ORDER BY r.record_id) FROM public.project_milestones r WHERE r.workspace_id = w AND r.project_record_id = ANY(fixture_ids)),
            'tasks', (SELECT jsonb_agg(to_jsonb(r) ORDER BY r.record_id) FROM public.tasks r WHERE r.workspace_id = w AND r.project_record_id = ANY(fixture_ids)),
            'milestone_tasks', (SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM public.project_milestone_tasks r WHERE r.workspace_id = w AND r.project_record_id = ANY(fixture_ids)),
            'relationships', (SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM public.opossum_relationships r WHERE r.workspace_id = w AND (r.source_record_id = ANY(fixture_ids) OR r.target_record_id = ANY(fixture_ids))),
            'mappings', (SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM public.legacy_record_mappings r WHERE r.workspace_id = w AND r.record_id = ANY(fixture_ids)),
            'knowledge', (SELECT to_jsonb(r) FROM public.knowledge_records r WHERE r.workspace_id = w AND r.record_id = k),
            'notifications', (SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM public.opossum_notifications r WHERE r.workspace_id = w AND r.related_record_id = ANY(fixture_ids))
        ) INTO observed_state;
        IF phase = 1 THEN
            before_state := observed_state;
            FOR i IN 1..5 LOOP
                p := fixture_ids[i];
                CASE i
                    WHEN 1 THEN test_label := 'Completed milestone'; expected := ARRAY['milestones'];
                    WHEN 2 THEN test_label := 'Incoming knowledge relationship'; expected := ARRAY['relationships'];
                    WHEN 3 THEN test_label := 'Outgoing knowledge relationship'; expected := ARRAY['relationships'];
                    WHEN 4 THEN test_label := 'Legacy mapping'; expected := ARRAY['legacy_mappings'];
                    WHEN 5 THEN test_label := 'Combined dependencies (including archived task)';
                        expected := ARRAY['tasks','milestones','relationships','legacy_mappings','notifications'];
                END CASE;
                SELECT reference_number INTO STRICT ref FROM public.projects WHERE workspace_id = w AND record_id = p;
                result := public.permanently_delete_archived_project(w, p, owner_id, ref);
                IF result->>'status' IS DISTINCT FROM 'dependencies_exist'
                   OR result->'blockers' IS DISTINCT FROM to_jsonb(expected) THEN
                    RAISE EXCEPTION 'FAIL: %: expected blockers %, got %', test_label, expected, result;
                END IF;
                RAISE NOTICE 'PASS: % blocks deletion: %', test_label, expected;
            END LOOP;
        ELSE
            IF observed_state IS DISTINCT FROM before_state THEN
                RAISE EXCEPTION 'FAIL: Refused deletion altered one or more fixture rows.';
            END IF;
        END IF;
    END LOOP;

    IF EXISTS (SELECT 1 FROM public.opossum_audit_log WHERE workspace_id = w AND record_id = ANY(fixture_ids) AND action = 'record.permanently_deleted')
       OR EXISTS (SELECT 1 FROM public.project_purge_authorizations WHERE workspace_id = w AND project_record_id = ANY(fixture_ids)) THEN
        RAISE EXCEPTION 'FAIL: Refused deletion left a success audit or purge authorization.';
    END IF;
    RAISE NOTICE 'PASS: All fixture rows, financial values and dependencies unchanged; no false deletion audit or purge authorization.';
    RAISE NOTICE 'ALL EXTENDED MIGRATION 014 REGRESSION TESTS PASSED.';
END;
$extended$;

ROLLBACK;

-- Read-only post-rollback confirmation of QA account state.
DO $cleanup_check$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.users u JOIN public.workspace_members wm ON wm.user_id = u.id
        WHERE u.email = 'qa-lifecycle-roles@example.invalid' AND u.status = 'disabled'
          AND wm.workspace_id = '2203c8c2-0839-4c11-88f7-bfc08ac0f418'
          AND wm.role = 'viewer' AND wm.status = 'suspended'
          AND NOT EXISTS (SELECT 1 FROM public.user_sessions s WHERE s.user_id = u.id AND s.revoked_at IS NULL AND s.expires_at > clock_timestamp())
    ) THEN
        RAISE EXCEPTION 'FAIL: QA account is not in its expected secured state after rollback.';
    END IF;
    RAISE NOTICE 'PASS: Rollback complete; QA account remains disabled, suspended Viewer with zero active sessions.';
END;
$cleanup_check$;
