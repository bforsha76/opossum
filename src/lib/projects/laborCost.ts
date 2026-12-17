import "server-only";
import type { PoolClient } from "pg";

export type Rate = { version: string; hourlyRate: string; effectiveAt: Date };
export const costReaders = ["owner", "admin", "manager"] as const;
export const rateEditors = ["owner", "admin"] as const;

export async function currentInternalRate(client: PoolClient, workspaceId: string) {
  const result = await client.query<Rate>(
    `SELECT version::text,hourly_rate_usd::text AS "hourlyRate",effective_at AS "effectiveAt"
       FROM public.people_internal_labor_rates WHERE workspace_id=$1
      ORDER BY effective_at DESC,version DESC LIMIT 1`, [workspaceId]
  );
  return result.rows[0] ?? null;
}

export async function readProjectLaborCost(client: PoolClient, workspaceId: string, projectId: string) {
  const result = await client.query<{
    hasAward: boolean;
    quotedHours: string;
    nonHourlyQuoteLines: number;
    reviewedHours: string;
    openPunches: number;
    unreviewedPunches: number;
    unpricedHours: string;
    knownCost: string;
    rows: { process: string; quotedHours: string | null; reviewedHours: string | null; knownCost: string; unpricedHours: string }[];
  }>(
    `WITH awards AS (
       SELECT h.snapshot
         FROM public.estimate_awards a
         JOIN public.estimate_revisions h
           ON (h.workspace_id,h.estimate_record_id,h.revision)=(a.workspace_id,a.estimate_id,a.revision)
        WHERE (a.workspace_id,a.project_id)=($1,$2)
     ), labor_lines AS (
       SELECT coalesce(nullif(btrim(part.line->>'shopProcess'),''),nullif(btrim(part.line->>'description'),''),'Unlabelled labor') AS process,
              CASE WHEN lower(btrim(part.line->>'unit')) IN ('hr','hrs','hour','hours')
                     THEN (part.line->>'quantity')::numeric END AS hours
         FROM awards a
        CROSS JOIN LATERAL jsonb_array_elements(a.snapshot->'lines') AS entry(line)
        CROSS JOIN LATERAL jsonb_array_elements(
          CASE WHEN jsonb_typeof(entry.line->'group'->'parts')='array' THEN entry.line->'group'->'parts'
               ELSE jsonb_build_array(entry.line) END
        ) AS part(line)
        WHERE entry.line->>'category'='labor' AND part.line->>'category'='labor'
     ), quoted AS (
       SELECT lower(regexp_replace(process,'[[:space:]]+',' ','g')) AS key,min(process) AS label,sum(hours) AS hours
         FROM labor_lines WHERE hours IS NOT NULL GROUP BY 1
     ), project_punches AS (
       SELECT id,clocked_in_at,clocked_out_at,reviewed_at FROM public.people_shifts
        WHERE (workspace_id,project_id)=($1,$2)
     ), reviewed AS (
       SELECT lower(regexp_replace(btrim(t.process_name),'[[:space:]]+',' ','g')) AS key,
              min(t.process_name) AS label,
              sum(t.seconds::numeric) AS seconds,
              coalesce(sum(t.seconds::numeric) FILTER (WHERE rate.hourly_rate_usd IS NULL),0) AS unpriced_seconds,
              coalesce(sum(t.seconds::numeric * rate.hourly_rate_usd),0) AS cost_seconds
         FROM project_punches s
         JOIN public.people_project_process_time t ON (t.workspace_id,t.shift_id)=($1,s.id)
         LEFT JOIN LATERAL (
           SELECT r.hourly_rate_usd FROM public.people_internal_labor_rates r
            WHERE r.workspace_id=$1 AND r.effective_at<=s.clocked_in_at
            ORDER BY r.effective_at DESC,r.version DESC LIMIT 1
         ) rate ON true
        WHERE s.reviewed_at IS NOT NULL AND s.clocked_out_at IS NOT NULL
        GROUP BY 1
     ), per_process AS (
       SELECT coalesce(r.label,q.label) AS label,q.hours,r.seconds,
              coalesce(r.unpriced_seconds,0) AS unpriced_seconds,coalesce(r.cost_seconds,0) AS cost_seconds
         FROM quoted q FULL JOIN reviewed r USING (key)
     )
     SELECT EXISTS (SELECT 1 FROM awards) AS "hasAward",
            coalesce((SELECT sum(hours) FROM labor_lines),0)::text AS "quotedHours",
            (SELECT count(*)::int FROM labor_lines WHERE hours IS NULL) AS "nonHourlyQuoteLines",
            (SELECT count(*)::int FROM project_punches WHERE clocked_out_at IS NULL) AS "openPunches",
            (SELECT count(*)::int FROM project_punches WHERE clocked_out_at IS NOT NULL AND reviewed_at IS NULL) AS "unreviewedPunches",
            round(coalesce(sum(seconds),0)/3600,4)::text AS "reviewedHours",
            round(coalesce(sum(unpriced_seconds),0)/3600,4)::text AS "unpricedHours",
            round(coalesce(sum(cost_seconds),0)/3600,2)::text AS "knownCost",
            coalesce(
              jsonb_agg(jsonb_build_object(
                'process',label,'quotedHours',hours::text,'reviewedHours',round(seconds/3600,4)::text,
                'knownCost',round(cost_seconds/3600,2)::text,'unpricedHours',round(unpriced_seconds/3600,4)::text
              ) ORDER BY lower(label)),'[]'::jsonb
            ) AS rows
       FROM per_process`, [workspaceId, projectId]
  );
  return result.rows[0];
}

// OPOSSUM reviewed time closeout v1
