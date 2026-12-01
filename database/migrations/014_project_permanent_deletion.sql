-- OPOSSUM CORE - Migration 014
-- Controlled permanent deletion for archived projects.
-- Migration runner supplies the transaction. No business records are purged
-- by applying this migration. PostgreSQL 16 compatible.
-- The current development database owner is trusted. Before commercial use,
-- separate migration/function ownership from runtime privileges and restrict
-- access to the authorization table. This is not a boundary against a DB owner.

-- Notifications that refer to records must refer to central records in the
-- same workspace. RESTRICT preserves notification history, including recipients.
ALTER TABLE public.opossum_notifications
    ADD CONSTRAINT notifications_related_central_record_fk
    FOREIGN KEY (workspace_id, related_record_id)
    REFERENCES public.opossum_records (workspace_id, id)
    ON DELETE RESTRICT;

CREATE INDEX notifications_related_central_record_idx
    ON public.opossum_notifications (workspace_id, related_record_id)
    WHERE related_record_id IS NOT NULL;

-- Transaction-scoped gate. Rows are inserted and removed within the same
-- purge transaction; rollback removes any uncommitted authorization.
CREATE TABLE public.project_purge_authorizations (
    transaction_id xid8 NOT NULL,
    workspace_id uuid NOT NULL,
    project_record_id uuid NOT NULL,
    PRIMARY KEY (transaction_id, workspace_id, project_record_id)
);

REVOKE ALL ON TABLE public.project_purge_authorizations FROM PUBLIC;

-- Retain migration 013's guards on all inserts, updates and dependent deletes.
-- Only the project's row and its own membership links may be deleted by the
-- controlled purge, for precisely the authorized project and transaction.
CREATE OR REPLACE FUNCTION public.guard_project_owned_record_write()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_project_id uuid;
BEGIN
    IF TG_OP = 'DELETE' AND TG_TABLE_SCHEMA = 'public'
       AND TG_TABLE_NAME IN ('projects', 'project_members') THEN
        IF TG_TABLE_NAME = 'projects' THEN
            v_project_id := OLD.record_id;
        ELSE
            v_project_id := OLD.project_record_id;
        END IF;

        IF EXISTS (
            SELECT 1
            FROM public.project_purge_authorizations a
            JOIN public.opossum_records r
              ON r.workspace_id = a.workspace_id
             AND r.id = a.project_record_id
            WHERE a.transaction_id = pg_current_xact_id_if_assigned()
              AND a.workspace_id = OLD.workspace_id
              AND a.project_record_id = v_project_id
              AND r.module_key = 'projects'
              AND r.record_type = 'project'
              AND r.lifecycle_status = 'archived'
        ) THEN
            RETURN OLD;
        END IF;
    END IF;

    IF TG_OP IN ('UPDATE', 'DELETE') THEN
        IF TG_TABLE_NAME = 'projects' THEN
            PERFORM public.require_active_project_for_write(
                OLD.workspace_id, OLD.record_id
            );
        ELSE
            PERFORM public.require_active_project_for_write(
                OLD.workspace_id, OLD.project_record_id
            );
        END IF;
    END IF;

    IF TG_OP IN ('INSERT', 'UPDATE') THEN
        IF TG_TABLE_NAME = 'projects' THEN
            PERFORM public.require_active_project_for_write(
                NEW.workspace_id, NEW.record_id
            );
        ELSE
            PERFORM public.require_active_project_for_write(
                NEW.workspace_id, NEW.project_record_id
            );
        END IF;
    END IF;

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$;

-- Application must supply the authenticated actor, never a client-supplied
-- actor identity. Session validation belongs to the API/service. This routine
-- independently checks workspace authorization under row locks.
CREATE FUNCTION public.permanently_delete_archived_project(
    p_workspace_id uuid,
    p_project_record_id uuid,
    p_actor_user_id uuid,
    p_confirmation_reference text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_record public.opossum_records%ROWTYPE;
    v_project public.projects%ROWTYPE;
    v_members jsonb;
    v_blockers text[] := ARRAY[]::text[];
    v_transaction_id xid8;
BEGIN
    -- Lock authorization rows through commit. Revocation, suspension, role
    -- changes and workspace closure conflict with these locks.
    PERFORM 1
    FROM public.workspace_members wm
    JOIN public.workspaces w ON w.id = wm.workspace_id
    JOIN public.users u ON u.id = wm.user_id
    WHERE wm.workspace_id = p_workspace_id
      AND wm.user_id = p_actor_user_id
      AND wm.role = 'owner'
      AND wm.status = 'active'
      AND w.status = 'active'
      AND u.status = 'active'
    FOR SHARE OF wm, w, u;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('status', 'forbidden');
    END IF;

    -- Serialize against archive/restore and central-record FK insertions.
    SELECT r.* INTO v_record
    FROM public.opossum_records r
    WHERE r.workspace_id = p_workspace_id
      AND r.id = p_project_record_id
      AND r.module_key = 'projects'
      AND r.record_type = 'project'
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('status', 'not_found');
    END IF;

    SELECT p.* INTO v_project
    FROM public.projects p
    WHERE p.workspace_id = p_workspace_id
      AND p.record_id = p_project_record_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('status', 'not_found');
    END IF;

    IF v_record.lifecycle_status <> 'archived' THEN
        RETURN jsonb_build_object('status', 'not_archived');
    END IF;

    IF p_confirmation_reference COLLATE "C" IS DISTINCT FROM
       v_project.reference_number::text COLLATE "C" THEN
        RETURN jsonb_build_object('status', 'confirmation_mismatch');
    END IF;

    -- Block rather than delete dependent business records, regardless of
    -- their own lifecycle status. Foreign keys remain the final backstop.
    IF EXISTS (SELECT 1 FROM public.tasks t
               WHERE t.workspace_id = p_workspace_id
                 AND t.project_record_id = p_project_record_id) THEN
        v_blockers := array_append(v_blockers, 'tasks');
    END IF;

    IF EXISTS (SELECT 1 FROM public.project_milestones m
               WHERE m.workspace_id = p_workspace_id
                 AND m.project_record_id = p_project_record_id) THEN
        v_blockers := array_append(v_blockers, 'milestones');
    END IF;

    IF EXISTS (SELECT 1 FROM public.opossum_relationships r
               WHERE r.workspace_id = p_workspace_id
                 AND (r.source_record_id = p_project_record_id
                   OR r.target_record_id = p_project_record_id)) THEN
        v_blockers := array_append(v_blockers, 'relationships');
    END IF;

    IF EXISTS (SELECT 1 FROM public.legacy_record_mappings m
               WHERE m.workspace_id = p_workspace_id
                 AND m.record_id = p_project_record_id) THEN
        v_blockers := array_append(v_blockers, 'legacy_mappings');
    END IF;

    IF EXISTS (SELECT 1 FROM public.knowledge_records k
               WHERE k.workspace_id = p_workspace_id
                 AND k.record_id = p_project_record_id) THEN
        v_blockers := array_append(v_blockers, 'knowledge_records');
    END IF;

    IF EXISTS (SELECT 1 FROM public.opossum_notifications n
               WHERE n.workspace_id = p_workspace_id
                 AND n.related_record_id = p_project_record_id) THEN
        v_blockers := array_append(v_blockers, 'notifications');
    END IF;

    IF cardinality(v_blockers) > 0 THEN
        RETURN jsonb_build_object('status', 'dependencies_exist',
                                  'blockers', to_jsonb(v_blockers));
    END IF;

    -- Central and project locks prevent concurrent additions to project
    -- membership links. Migration 013 blocks other writes while archived.
    SELECT COALESCE(jsonb_agg(to_jsonb(pm) ORDER BY pm.id), '[]'::jsonb)
    INTO v_members
    FROM public.project_members pm
    WHERE pm.workspace_id = p_workspace_id
      AND pm.project_record_id = p_project_record_id;

    -- Preserve the existing central audit format and extend it with the
    -- complete project and membership snapshots, including numeric values.
    INSERT INTO public.opossum_audit_log (
        workspace_id, actor_user_id, record_id, module_key, action,
        previous_data
    ) VALUES (
        p_workspace_id, p_actor_user_id, p_project_record_id, 'projects',
        'record.permanently_deleted',
        to_jsonb(v_record) || jsonb_build_object(
            'project', to_jsonb(v_project), 'project_members', v_members
        )
    );

    v_transaction_id := pg_current_xact_id();
    INSERT INTO public.project_purge_authorizations (
        transaction_id, workspace_id, project_record_id
    ) VALUES (v_transaction_id, p_workspace_id, p_project_record_id);

    DELETE FROM public.project_members
    WHERE workspace_id = p_workspace_id
      AND project_record_id = p_project_record_id;

    DELETE FROM public.projects
    WHERE workspace_id = p_workspace_id
      AND record_id = p_project_record_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Expected project row was not deleted.';
    END IF;

    DELETE FROM public.opossum_records
    WHERE workspace_id = p_workspace_id
      AND id = p_project_record_id
      AND lifecycle_status = 'archived';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Expected central record was not deleted.';
    END IF;

    DELETE FROM public.project_purge_authorizations
    WHERE transaction_id = v_transaction_id
      AND workspace_id = p_workspace_id
      AND project_record_id = p_project_record_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Expected purge authorization was not removed.';
    END IF;

    RETURN jsonb_build_object('status', 'deleted',
                              'project_id', p_project_record_id,
                              'reference_number', v_project.reference_number);
END;
$$;

REVOKE ALL ON FUNCTION public.permanently_delete_archived_project(
    uuid, uuid, uuid, text
) FROM PUBLIC;
