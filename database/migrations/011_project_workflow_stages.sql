-- Migration 011: Project Workflow Stages
-- Adds Kanban workflow tracking to existing projects.

ALTER TABLE public.projects
ADD COLUMN workflow_stage VARCHAR(30)
NOT NULL DEFAULT 'planning';

ALTER TABLE public.projects
ADD CONSTRAINT projects_workflow_stage_check
CHECK (
  workflow_stage IN (
    'planning',
    'design',
    'execution',
    'review',
    'completed'
  )
);
