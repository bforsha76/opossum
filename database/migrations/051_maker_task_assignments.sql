CREATE TABLE public.maker_task_routes (
    workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE RESTRICT,
    task_id uuid NOT NULL,
    project_id uuid NOT NULL,
    stage text NOT NULL CHECK (stage IN (
        'milling','cutting','cnc','fabrication','welding','assembly',
        'sanding','finishing','staged','shipped_installed'
    )),
    process_name text NOT NULL CHECK (char_length(btrim(process_name)) BETWEEN 1 AND 150),
    worker_id uuid,
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (workspace_id, task_id),
    FOREIGN KEY (workspace_id, worker_id)
        REFERENCES public.workspace_members(workspace_id, user_id) ON DELETE RESTRICT
);

-- Existing task lifecycle remains the source of truth for availability.
CREATE INDEX maker_task_routes_project_worker ON public.maker_task_routes(workspace_id,project_id,worker_id);
