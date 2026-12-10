-- OPOSSUM CORE - Local regression test for migration 013.
-- No changes are persisted. This does not test the archive/restore API.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $test$
DECLARE
    v_workspace CONSTANT uuid := '2203c8c2-0839-4c11-88f7-bfc08ac0f418';
    v_project uuid;
    v_table record;
    v_count bigint;
    v_updated bigint;
    v_constraint text;
    v_passed integer := 0;
    v_skipped integer := 0;
BEGIN
    IF current_database() <> 'opossum_dev'
        OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet THEN
        RAISE EXCEPTION 'Safety check failed: local opossum_dev database required.';
    END IF;

    SELECT p.record_id INTO STRICT v_project
    FROM public.projects AS p
    JOIN public.opossum_records AS r
      ON r.workspace_id = p.workspace_id AND r.id = p.record_id
    WHERE p.workspace_id = v_workspace
      AND p.name = 'QA - Lifecycle Validation'
      AND r.module_key = 'projects' AND r.record_type = 'project'
      AND r.lifecycle_status = 'active'
    FOR UPDATE OF r;

    RAISE NOTICE 'PASS: Local active QA project located.';

    UPDATE public.opossum_records
    SET lifecycle_status = 'archived', archived_at = NOW(), updated_at = NOW()
    WHERE workspace_id = v_workspace AND id = v_project;

    FOR v_table IN
        SELECT * FROM (VALUES
            ('projects', 'record_id', 'name'),
            ('tasks', 'project_record_id', 'title'),
            ('project_milestones', 'project_record_id', 'name'),
            ('project_milestone_tasks', 'project_record_id', 'created_at'),
            ('project_members', 'project_record_id', 'joined_at')
        ) AS t(table_name, parent_column, test_column)
    LOOP
        EXECUTE format('SELECT count(*) FROM public.%I WHERE workspace_id = $1 AND %I = $2',
            v_table.table_name, v_table.parent_column)
        INTO v_count USING v_workspace, v_project;

        IF v_count = 0 THEN
            v_skipped := v_skipped + 1;
            RAISE NOTICE 'SKIP: % - no QA rows available.', v_table.table_name;
            CONTINUE;
        END IF;

        BEGIN
            EXECUTE format('UPDATE public.%I SET %I = %I WHERE workspace_id = $1 AND %I = $2',
                v_table.table_name, v_table.test_column, v_table.test_column, v_table.parent_column)
            USING v_workspace, v_project;
            RAISE EXCEPTION 'FAIL: Archived % accepted an update.', v_table.table_name;
        EXCEPTION WHEN SQLSTATE '55000' THEN
            GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
            IF v_constraint IS DISTINCT FROM 'opossum_project_lifecycle_write_guard' THEN
                RAISE;
            END IF;
            RAISE NOTICE 'PASS: Archived % rejects updates (% rows preserved).', v_table.table_name, v_count;
        END;

        BEGIN
            EXECUTE format('DELETE FROM public.%I WHERE workspace_id = $1 AND %I = $2',
                v_table.table_name, v_table.parent_column)
            USING v_workspace, v_project;
            RAISE EXCEPTION 'FAIL: Archived % accepted a delete.', v_table.table_name;
        EXCEPTION WHEN SQLSTATE '55000' THEN
            GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
            IF v_constraint IS DISTINCT FROM 'opossum_project_lifecycle_write_guard' THEN
                RAISE;
            END IF;
            RAISE NOTICE 'PASS: Archived % rejects deletes.', v_table.table_name;
        END;

        -- Even a duplicate insert must encounter the lifecycle guard first.
        BEGIN
            EXECUTE format('INSERT INTO public.%I SELECT * FROM public.%I WHERE workspace_id = $1 AND %I = $2 LIMIT 1',
                v_table.table_name, v_table.table_name, v_table.parent_column)
            USING v_workspace, v_project;
            RAISE EXCEPTION 'FAIL: Archived % accepted an insert.', v_table.table_name;
        EXCEPTION WHEN SQLSTATE '55000' THEN
            GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
            IF v_constraint IS DISTINCT FROM 'opossum_project_lifecycle_write_guard' THEN
                RAISE;
            END IF;
            RAISE NOTICE 'PASS: Archived % rejects inserts.', v_table.table_name;
        END;

        v_passed := v_passed + 1;
    END LOOP;

    UPDATE public.opossum_records
    SET lifecycle_status = 'active', archived_at = NULL, updated_at = NOW()
    WHERE workspace_id = v_workspace AND id = v_project;

    FOR v_table IN
        SELECT * FROM (VALUES
            ('projects', 'record_id', 'name'),
            ('tasks', 'project_record_id', 'title'),
            ('project_milestones', 'project_record_id', 'name'),
            ('project_milestone_tasks', 'project_record_id', 'created_at'),
            ('project_members', 'project_record_id', 'joined_at')
        ) AS t(table_name, parent_column, test_column)
    LOOP
        EXECUTE format('SELECT count(*) FROM public.%I WHERE workspace_id = $1 AND %I = $2',
            v_table.table_name, v_table.parent_column)
        INTO v_count USING v_workspace, v_project;
        IF v_count = 0 THEN CONTINUE; END IF;

        EXECUTE format('UPDATE public.%I SET %I = %I WHERE workspace_id = $1 AND %I = $2',
            v_table.table_name, v_table.test_column, v_table.test_column, v_table.parent_column)
        USING v_workspace, v_project;
        GET DIAGNOSTICS v_updated = ROW_COUNT;
        IF v_updated <> v_count THEN
            RAISE EXCEPTION 'FAIL: Restored % update count mismatch.', v_table.table_name;
        END IF;
        RAISE NOTICE 'PASS: Restored % accepts updates (% rows).', v_table.table_name, v_updated;
    END LOOP;

    RAISE NOTICE 'RESULT: % table groups passed; % skipped for missing QA data.', v_passed, v_skipped;
END;
$test$;

ROLLBACK;
\echo Test transaction rolled back. No business data changes saved.
