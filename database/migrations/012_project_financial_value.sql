-- ==========================================
-- OPOSSUM CORE
-- Migration 012: Project Financial Value
-- ==========================================

ALTER TABLE projects
ADD COLUMN project_value NUMERIC(14,2);

ALTER TABLE projects
ADD CONSTRAINT projects_value_nonnegative_check
CHECK (
    project_value IS NULL
    OR project_value >= 0
);

COMMENT ON COLUMN projects.project_value IS
'Expected or contracted project revenue in USD.
NULL indicates that a financial value has not been assigned.';