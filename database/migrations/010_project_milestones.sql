-- ============================================================
-- OPOSSUM CORE - Migration 010
-- Project milestones and milestone-to-task associations
-- PostgreSQL 16+
-- Apply once, after migrations 001-009, to the intended database.
-- ============================================================

BEGIN;

-- Independent milestone reference numbering. This intentionally does
-- not replace the shared project/task reference function.
CREATE SEQUENCE opossum_milestone_reference_seq
    AS BIGINT START WITH 1 INCREMENT BY 1 NO CYCLE;

CREATE OR REPLACE FUNCTION set_milestone_reference()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW.reference_number IS NULL THEN
        NEW.reference_number := 'MLS-' ||
            LPAD(nextval('opossum_milestone_reference_seq')::TEXT, 5, '0');
    END IF;
    RETURN NEW;
END;
$$;

-- Every milestone also has a corresponding opossum_records row,
-- created by the application with module_key='projects' and
-- record_type='milestone'.
CREATE TABLE project_milestones (
    record_id UUID PRIMARY KEY,
    workspace_id UUID NOT NULL,
    project_record_id UUID NOT NULL,
    reference_number VARCHAR(30) NOT NULL,
    name VARCHAR(200) NOT NULL,
    description TEXT,
    status VARCHAR(30) NOT NULL DEFAULT 'not_started',
    target_date DATE,
    completed_at TIMESTAMPTZ,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT milestones_record_fk
        FOREIGN KEY (workspace_id, record_id)
        REFERENCES opossum_records(workspace_id, id)
        ON DELETE RESTRICT,
    CONSTRAINT milestones_project_fk
        FOREIGN KEY (workspace_id, project_record_id)
        REFERENCES projects(workspace_id, record_id)
        ON DELETE RESTRICT,
    CONSTRAINT milestones_reference_unique
        UNIQUE (workspace_id, reference_number),
    CONSTRAINT milestones_workspace_record_unique
        UNIQUE (workspace_id, record_id),
    -- Used to ensure milestone-task links stay within one project.
    CONSTRAINT milestones_workspace_project_record_unique
        UNIQUE (workspace_id, project_record_id, record_id),
    CONSTRAINT milestones_name_nonblank
        CHECK (length(btrim(name)) > 0),
    CONSTRAINT milestones_status_check
        CHECK (status IN ('not_started', 'in_progress', 'on_hold', 'completed')),
    CONSTRAINT milestones_completion_consistency
        CHECK (
            (status = 'completed' AND completed_at IS NOT NULL)
            OR (status <> 'completed' AND completed_at IS NULL)
        )
);

CREATE TRIGGER milestones_reference_trigger
BEFORE INSERT ON project_milestones
FOR EACH ROW
EXECUTE FUNCTION set_milestone_reference();

-- The existing tasks table already has UNIQUE(workspace_id, record_id),
-- but this additional unique key lets the association table enforce
-- that a linked task belongs to the SAME project as its milestone.
ALTER TABLE tasks
    ADD CONSTRAINT tasks_workspace_project_record_unique
    UNIQUE (workspace_id, project_record_id, record_id);

CREATE TABLE project_milestone_tasks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL,
    project_record_id UUID NOT NULL,
    milestone_record_id UUID NOT NULL,
    task_record_id UUID NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT milestone_tasks_milestone_fk
        FOREIGN KEY (workspace_id, project_record_id, milestone_record_id)
        REFERENCES project_milestones(workspace_id, project_record_id, record_id)
        ON DELETE RESTRICT,
    CONSTRAINT milestone_tasks_task_fk
        FOREIGN KEY (workspace_id, project_record_id, task_record_id)
        REFERENCES tasks(workspace_id, project_record_id, record_id)
        ON DELETE RESTRICT,
    -- A task can be assigned to at most one milestone in v0.1.
    CONSTRAINT milestone_tasks_one_milestone_per_task
        UNIQUE (workspace_id, task_record_id),
    CONSTRAINT milestone_tasks_unique_link
        UNIQUE (workspace_id, milestone_record_id, task_record_id)
);

CREATE INDEX idx_milestones_project_order
    ON project_milestones(workspace_id, project_record_id, sort_order, created_at);

CREATE INDEX idx_milestones_project_status
    ON project_milestones(workspace_id, project_record_id, status);

CREATE INDEX idx_milestones_project_target
    ON project_milestones(workspace_id, project_record_id, target_date);

CREATE INDEX idx_milestone_tasks_milestone
    ON project_milestone_tasks(workspace_id, milestone_record_id);

CREATE INDEX idx_milestone_tasks_project
    ON project_milestone_tasks(workspace_id, project_record_id);

COMMIT;

-- Post-migration verification (run separately):
-- SELECT to_regclass('public.project_milestones'),
--        to_regclass('public.project_milestone_tasks');
-- SELECT conname FROM pg_constraint
-- WHERE conrelid IN ('project_milestones'::regclass,
--                 'project_milestone_tasks'::regclass)
-- ORDER BY conname;
