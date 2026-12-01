-- OPOSSUM CORE - Migration 013
-- Protect project-owned data against writes while the project is inactive.
-- The migration runner supplies the transaction.
-- No records are archived, restored, or deleted by this migration.

CREATE FUNCTION require_active_project_for_write(
    p_workspace_id UUID,
    p_project_record_id UUID
)
RETURNS VOID
LANGUAGE plpgsql
AS $$
DECLARE
    v_lifecycle_status VARCHAR(20);
BEGIN
    -- Standalone tasks may have no project.
    IF p_project_record_id IS NULL THEN
        RETURN;
    END IF;

    -- Hold a shared row lock until the transaction completes.
    -- This conflicts with the central lifecycle service's FOR UPDATE lock.
    SELECT r.lifecycle_status
    INTO v_lifecycle_status
    FROM opossum_records AS r
    WHERE r.workspace_id = p_workspace_id
      AND r.id = p_project_record_id
      AND r.module_key = 'projects'
      AND r.record_type = 'project'
    FOR SHARE;

    IF v_lifecycle_status IS DISTINCT FROM 'active' THEN
        RAISE EXCEPTION USING
            ERRCODE = '55000',
            MESSAGE = 'Project must be active before its records can be modified.',
            CONSTRAINT = 'opossum_project_lifecycle_write_guard';
    END IF;
END;
$$;

CREATE FUNCTION guard_project_owned_record_write()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    -- Check the old parent as well as the new parent so an inactive
    -- project's records cannot be moved to another project or detached.
    IF TG_OP IN ('UPDATE', 'DELETE') THEN
        IF TG_TABLE_NAME = 'projects' THEN
            PERFORM require_active_project_for_write(
                OLD.workspace_id, OLD.record_id
            );
        ELSE
            PERFORM require_active_project_for_write(
                OLD.workspace_id, OLD.project_record_id
            );
        END IF;
    END IF;

    IF TG_OP IN ('INSERT', 'UPDATE') THEN
        IF TG_TABLE_NAME = 'projects' THEN
            PERFORM require_active_project_for_write(
                NEW.workspace_id, NEW.record_id
            );
        ELSE
            PERFORM require_active_project_for_write(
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

CREATE TRIGGER projects_lifecycle_write_guard
BEFORE INSERT OR UPDATE OR DELETE ON projects
FOR EACH ROW
EXECUTE FUNCTION guard_project_owned_record_write();

CREATE TRIGGER tasks_project_lifecycle_write_guard
BEFORE INSERT OR UPDATE OR DELETE ON tasks
FOR EACH ROW
EXECUTE FUNCTION guard_project_owned_record_write();

CREATE TRIGGER milestones_project_lifecycle_write_guard
BEFORE INSERT OR UPDATE OR DELETE ON project_milestones
FOR EACH ROW
EXECUTE FUNCTION guard_project_owned_record_write();

CREATE TRIGGER milestone_tasks_project_lifecycle_write_guard
BEFORE INSERT OR UPDATE OR DELETE ON project_milestone_tasks
FOR EACH ROW
EXECUTE FUNCTION guard_project_owned_record_write();

CREATE TRIGGER project_members_lifecycle_write_guard
BEFORE INSERT OR UPDATE OR DELETE ON project_members
FOR EACH ROW
EXECUTE FUNCTION guard_project_owned_record_write();
