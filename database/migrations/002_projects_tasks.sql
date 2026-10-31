-- ============================================================
-- OPOSSUM DATABASE MIGRATION 002
-- Projects, Tasks, Memberships, Dependencies, and References
-- ============================================================

-- 1. Permanent project and task reference sequences

CREATE SEQUENCE opossum_project_reference_seq
    AS BIGINT
    START WITH 1
    INCREMENT BY 1
    NO CYCLE;

CREATE SEQUENCE opossum_task_reference_seq
    AS BIGINT
    START WITH 1
    INCREMENT BY 1
    NO CYCLE;


-- 2. Reference number generation function

CREATE OR REPLACE FUNCTION next_opossum_reference(
    p_workspace_id UUID,
    p_record_type VARCHAR(50),
    p_prefix VARCHAR(10)
)
RETURNS VARCHAR(30)
LANGUAGE plpgsql
AS $$
DECLARE
    next_number BIGINT;
BEGIN
    IF p_record_type = 'project' THEN
        next_number := nextval('opossum_project_reference_seq');

    ELSIF p_record_type = 'task' THEN
        next_number := nextval('opossum_task_reference_seq');

    ELSE
        RAISE EXCEPTION 'Unsupported reference type: %', p_record_type;
    END IF;

    RETURN p_prefix || '-' || LPAD(next_number::TEXT, 5, '0');
END;
$$;


-- 3. Projects

CREATE TABLE projects (
    record_id UUID PRIMARY KEY,
    workspace_id UUID NOT NULL,
    reference_number VARCHAR(30) NOT NULL,

    name VARCHAR(200) NOT NULL,
    description TEXT,

    status VARCHAR(30) NOT NULL DEFAULT 'planning',
    priority VARCHAR(20) NOT NULL DEFAULT 'normal',

    start_date DATE,
    target_completion_date DATE,

    budget NUMERIC(14,2),
    actual_cost NUMERIC(14,2) NOT NULL DEFAULT 0,

    owner_user_id UUID NOT NULL,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT projects_record_fk
        FOREIGN KEY (workspace_id, record_id)
        REFERENCES opossum_records(workspace_id, id)
        ON DELETE RESTRICT,

    CONSTRAINT projects_owner_fk
        FOREIGN KEY (workspace_id, owner_user_id)
        REFERENCES workspace_members(workspace_id, user_id)
        ON DELETE RESTRICT,

    CONSTRAINT projects_reference_unique
        UNIQUE (workspace_id, reference_number),

    CONSTRAINT projects_workspace_record_unique
        UNIQUE (workspace_id, record_id),

    CONSTRAINT projects_status_check
        CHECK (status IN (
            'planning',
            'active',
            'on_hold',
            'completed',
            'cancelled'
        )),

    CONSTRAINT projects_priority_check
        CHECK (priority IN (
            'low',
            'normal',
            'high',
            'urgent'
        )),

    CONSTRAINT projects_budget_check
        CHECK (budget IS NULL OR budget >= 0),

    CONSTRAINT projects_actual_cost_check
        CHECK (actual_cost >= 0),

    CONSTRAINT projects_dates_check
        CHECK (
            target_completion_date IS NULL
            OR start_date IS NULL
            OR target_completion_date >= start_date
        )
);


-- 4. Automatic project reference numbers

CREATE OR REPLACE FUNCTION set_project_reference()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW.reference_number IS NULL THEN
        NEW.reference_number :=
            next_opossum_reference(
                NEW.workspace_id,
                'project',
                'PRJ'
            );
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER projects_reference_trigger
BEFORE INSERT ON projects
FOR EACH ROW
EXECUTE FUNCTION set_project_reference();


-- 5. Project members

CREATE TABLE project_members (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    workspace_id UUID NOT NULL,
    project_record_id UUID NOT NULL,
    user_id UUID NOT NULL,

    role VARCHAR(30) NOT NULL DEFAULT 'member',

    joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT project_members_project_fk
        FOREIGN KEY (workspace_id, project_record_id)
        REFERENCES projects(workspace_id, record_id)
        ON DELETE RESTRICT,

    CONSTRAINT project_members_workspace_member_fk
        FOREIGN KEY (workspace_id, user_id)
        REFERENCES workspace_members(workspace_id, user_id)
        ON DELETE RESTRICT,

    CONSTRAINT project_members_unique
        UNIQUE (workspace_id, project_record_id, user_id),

    CONSTRAINT project_members_role_check
        CHECK (role IN ('member', 'viewer'))
);
-- Automatically add the project owner as a project member

CREATE OR REPLACE FUNCTION add_project_owner_as_member()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    INSERT INTO project_members (
        workspace_id,
        project_record_id,
        user_id,
        role
    )
    VALUES (
        NEW.workspace_id,
        NEW.record_id,
        NEW.owner_user_id,
        'member'
    )
    ON CONFLICT (
        workspace_id,
        project_record_id,
        user_id
    )
    DO NOTHING;

    RETURN NEW;
END;
$$;


CREATE TRIGGER projects_owner_membership_trigger
AFTER INSERT ON projects
FOR EACH ROW
EXECUTE FUNCTION add_project_owner_as_member();

-- 6. Tasks

CREATE TABLE tasks (
    record_id UUID PRIMARY KEY,
    workspace_id UUID NOT NULL,
    reference_number VARCHAR(30) NOT NULL,

    project_record_id UUID,

    title VARCHAR(200) NOT NULL,
    description TEXT,

    status VARCHAR(30) NOT NULL DEFAULT 'not_started',
    priority VARCHAR(20) NOT NULL DEFAULT 'normal',

    assigned_user_id UUID,

    due_date DATE,
    completed_at TIMESTAMPTZ,

    sort_order INTEGER NOT NULL DEFAULT 0,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT tasks_record_fk
        FOREIGN KEY (workspace_id, record_id)
        REFERENCES opossum_records(workspace_id, id)
        ON DELETE RESTRICT,

    CONSTRAINT tasks_project_fk
        FOREIGN KEY (workspace_id, project_record_id)
        REFERENCES projects(workspace_id, record_id)
        ON DELETE RESTRICT,

    CONSTRAINT tasks_assignee_fk
        FOREIGN KEY (workspace_id, assigned_user_id)
        REFERENCES workspace_members(workspace_id, user_id)
        ON DELETE RESTRICT,

    CONSTRAINT tasks_reference_unique
        UNIQUE (workspace_id, reference_number),

    CONSTRAINT tasks_workspace_record_unique
        UNIQUE (workspace_id, record_id),

    CONSTRAINT tasks_status_check
        CHECK (status IN (
            'not_started',
            'in_progress',
            'blocked',
            'completed',
            'cancelled'
        )),

    CONSTRAINT tasks_priority_check
        CHECK (priority IN (
            'low',
            'normal',
            'high',
            'urgent'
        ))
);
-- Ensure project owners and task assignees have active workspace membership

CREATE OR REPLACE FUNCTION validate_active_workspace_member()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    member_status VARCHAR(30);
    assigned_user UUID;
BEGIN
    IF TG_TABLE_NAME = 'projects' THEN
        assigned_user := NEW.owner_user_id;
    ELSIF TG_TABLE_NAME = 'tasks' THEN
        assigned_user := NEW.assigned_user_id;
    END IF;

    -- Unassigned tasks are permitted.
    IF assigned_user IS NULL THEN
        RETURN NEW;
    END IF;

    SELECT status
    INTO member_status
    FROM workspace_members
    WHERE workspace_id = NEW.workspace_id
      AND user_id = assigned_user
    FOR SHARE;

    IF member_status IS DISTINCT FROM 'active' THEN
        RAISE EXCEPTION
            'User % must have active workspace membership before being assigned.',
            assigned_user;
    END IF;

    RETURN NEW;
END;
$$;


CREATE TRIGGER projects_active_owner_trigger
BEFORE INSERT OR UPDATE OF owner_user_id, workspace_id
ON projects
FOR EACH ROW
EXECUTE FUNCTION validate_active_workspace_member();


CREATE TRIGGER tasks_active_assignee_trigger
BEFORE INSERT OR UPDATE OF assigned_user_id, workspace_id
ON tasks
FOR EACH ROW
EXECUTE FUNCTION validate_active_workspace_member();
-- Prevent suspending workspace members with active assignments

CREATE OR REPLACE FUNCTION prevent_suspending_assigned_member()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW.status <> 'active' AND OLD.status = 'active' THEN

        IF EXISTS (
            SELECT 1
            FROM projects
            WHERE workspace_id = NEW.workspace_id
              AND owner_user_id = NEW.user_id
        ) THEN
            RAISE EXCEPTION
                'Cannot suspend user % while they own projects. Reassign project ownership first.',
                NEW.user_id;
        END IF;

        IF EXISTS (
            SELECT 1
            FROM tasks
            WHERE workspace_id = NEW.workspace_id
              AND assigned_user_id = NEW.user_id
        ) THEN
            RAISE EXCEPTION
                'Cannot suspend user % while they have assigned tasks. Reassign those tasks first.',
                NEW.user_id;
        END IF;

    END IF;

    RETURN NEW;
END;
$$;


CREATE TRIGGER workspace_member_assignment_status_trigger
BEFORE UPDATE OF status ON workspace_members
FOR EACH ROW
EXECUTE FUNCTION prevent_suspending_assigned_member();

-- 7. Automatic task reference numbers

CREATE OR REPLACE FUNCTION set_task_reference()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW.reference_number IS NULL THEN
        NEW.reference_number :=
            next_opossum_reference(
                NEW.workspace_id,
                'task',
                'TSK'
            );
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER tasks_reference_trigger
BEFORE INSERT ON tasks
FOR EACH ROW
EXECUTE FUNCTION set_task_reference();


-- 8. Task dependencies

CREATE TABLE task_dependencies (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    workspace_id UUID NOT NULL,
    task_record_id UUID NOT NULL,
    depends_on_task_record_id UUID NOT NULL,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT task_dependencies_task_fk
        FOREIGN KEY (workspace_id, task_record_id)
        REFERENCES tasks(workspace_id, record_id)
        ON DELETE RESTRICT,

    CONSTRAINT task_dependencies_dependency_fk
        FOREIGN KEY (workspace_id, depends_on_task_record_id)
        REFERENCES tasks(workspace_id, record_id)
        ON DELETE RESTRICT,

    CONSTRAINT task_dependencies_unique
        UNIQUE (
            workspace_id,
            task_record_id,
            depends_on_task_record_id
        ),

    CONSTRAINT task_dependencies_no_self_reference
        CHECK (task_record_id <> depends_on_task_record_id)
);
-- Prevent circular task dependencies

CREATE OR REPLACE FUNCTION prevent_task_dependency_cycles()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    -- Serialize dependency changes within this workspace.
    PERFORM pg_advisory_xact_lock(
        hashtextextended(NEW.workspace_id::TEXT, 0)
    );

    IF EXISTS (
        WITH RECURSIVE dependency_chain(task_id) AS (
            SELECT NEW.depends_on_task_record_id

            UNION

            SELECT td.depends_on_task_record_id
            FROM task_dependencies td
            INNER JOIN dependency_chain dc
                ON td.task_record_id = dc.task_id
            WHERE td.workspace_id = NEW.workspace_id
        )
        SELECT 1
        FROM dependency_chain
        WHERE task_id = NEW.task_record_id
    ) THEN
        RAISE EXCEPTION
            'Circular task dependency detected. This dependency cannot be created.';
    END IF;

    RETURN NEW;
END;
$$;


CREATE TRIGGER task_dependencies_cycle_trigger
BEFORE INSERT OR UPDATE OF
    task_record_id,
    depends_on_task_record_id,
    workspace_id
ON task_dependencies
FOR EACH ROW
EXECUTE FUNCTION prevent_task_dependency_cycles();

-- 9. Indexes

CREATE INDEX idx_projects_workspace_status
    ON projects(workspace_id, status);

CREATE INDEX idx_projects_owner
    ON projects(workspace_id, owner_user_id);

CREATE INDEX idx_project_members_user
    ON project_members(workspace_id, user_id);

CREATE INDEX idx_tasks_workspace_status
    ON tasks(workspace_id, status);

CREATE INDEX idx_tasks_project
    ON tasks(workspace_id, project_record_id);

CREATE INDEX idx_tasks_assignee
    ON tasks(workspace_id, assigned_user_id);

CREATE INDEX idx_tasks_due_date
    ON tasks(workspace_id, due_date);

CREATE INDEX idx_task_dependencies_task
    ON task_dependencies(workspace_id, task_record_id);

CREATE INDEX idx_task_dependencies_blocking
    ON task_dependencies(workspace_id, depends_on_task_record_id);


-- ============================================================
-- END OF MIGRATION 002
-- ============================================================