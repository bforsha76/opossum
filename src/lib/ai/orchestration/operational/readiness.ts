import "server-only";
import {hashSessionToken} from "../../../auth/session";
import {parseExplicitSelection} from "../activation/readiness";
import {AiContextError} from "../context/contracts";
import {withContextReadOnly} from "../context/postgres";
import type {AiContextPool, AiContextClient} from "../context/postgres";
import {OPERATIONAL_READINESS} from "./contracts";
import type {OperationalReadiness} from "./contracts";

export const TARGET_SQL = `SELECT current_database() db,host(inet_server_addr()) address,inet_server_port() port,
 current_user role,session_user login,current_setting('server_version_num')::int version,
 current_setting('transaction_read_only') read_only,pg_get_userbyid(d.datdba) owner,
 r.rolsuper,r.rolcreaterole,r.rolbypassrls,r.rolreplication
 FROM pg_database d JOIN pg_roles r ON r.rolname=current_user WHERE d.datname=current_database()`;
export const BINDING_SQL = `SELECT s.id::text session_id,u.id::text user_id,w.id::text workspace_id,wm.role::text role
 FROM public.user_sessions s JOIN public.users u ON u.id=s.user_id
 JOIN public.workspace_members wm ON wm.user_id=u.id JOIN public.workspaces w ON w.id=wm.workspace_id
 WHERE s.token_hash=$1 AND s.id=$2::uuid AND w.id=$3::uuid
 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
 AND u.status='active' AND wm.status='active' AND w.status='active'
 AND wm.role IN ('owner','admin') LIMIT 2`;
export const HISTORY_SQL = `SELECT version,description FROM public.schema_migrations ORDER BY version DESC LIMIT 3`;
export const SCHEMA_SQL = `SELECT relname,relrowsecurity,relforcerowsecurity,pg_get_userbyid(relowner) owner,
 EXISTS(SELECT 1 FROM aclexplode(coalesce(relacl,acldefault('r',relowner))) a WHERE a.grantee<>c.relowner) unsafe_acl
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='public' AND relkind IN ('r','p') AND left(relname,3)='ai_' ORDER BY 1`;
export const RUNTIME_SQL = `SELECT EXISTS(SELECT 1 FROM pg_namespace WHERE nspname='ai_runtime') runtime_present`;
export const AI_TABLES = Object.freeze([
  "ai_conversations","ai_messages","ai_message_contents","ai_runs","ai_run_steps","ai_context_sources","ai_run_events",
  "ai_job_queues","ai_job_workers","ai_jobs","ai_job_events",
  "ai_meter_accounts","ai_meter_periods","ai_meter_rates","ai_meter_requests","ai_meter_attempts","ai_meter_events",
].sort());
export type ReadinessDependencies = Readonly<{
  pool: AiContextPool;
  getCookie: () => Promise<string | null>;
  getSelection: () => Promise<string | null>;
}>;
function unavailable(): never { throw new AiContextError("unavailable"); }
function deny(): never { throw new AiContextError("denied"); }
async function target(c: AiContextClient) {
  const rows = (await c.query(TARGET_SQL)).rows, r = rows[0];
  if (rows.length !== 1 || r.db !== "opossum_dev" || r.address !== "127.0.0.1" || r.port !== 5432 ||
      r.role !== "opossum_dev_user" || r.login !== r.role || r.owner !== r.role ||
      !Number.isInteger(r.version) || r.version < 160000 || r.version >= 170000 || r.read_only !== "on" ||
      !["rolsuper","rolcreaterole","rolbypassrls","rolreplication"].every(k => r[k] === false)) unavailable();
}
async function bind(c: AiContextClient, digest: string, chosen: ReturnType<typeof parseExplicitSelection>) {
  const rows = (await c.query(BINDING_SQL, [digest, chosen.sessionId, chosen.workspaceId])).rows, r = rows[0];
  if (rows.length !== 1 || r.session_id !== chosen.sessionId || r.workspace_id !== chosen.workspaceId ||
      typeof r.user_id !== "string" || !/^[a-f0-9-]{36}$/.test(r.user_id) || !["owner","admin"].includes(r.role)) deny();
  return JSON.stringify([r.session_id,r.user_id,r.workspace_id,r.role]);
}
export async function readOperationalReadiness(deps: ReadinessDependencies): Promise<OperationalReadiness> {
  const token = await deps.getCookie();
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw new AiContextError("unauthenticated");
  const chosen = parseExplicitSelection(await deps.getSelection()), digest = hashSessionToken(token);
  return withContextReadOnly(deps.pool, async c => {
    await target(c);
    const initial = await bind(c, digest, chosen);
    const history = (await c.query(HISTORY_SQL)).rows;
    const names = ["088_ai_durable_metering_foundation.sql","087_ai_durable_job_foundation.sql","086_ai_orchestration_persistence.sql"];
    if (history.length !== names.length || !history.every((r,i) => r.description === names[i] && r.version === names[i].slice(0,3))) unavailable();
    const tables = (await c.query(SCHEMA_SQL)).rows;
    if (tables.length !== AI_TABLES.length || !tables.every((r,i) => r.relname === AI_TABLES[i] &&
        r.relrowsecurity === true && r.relforcerowsecurity === true && r.owner === "opossum_dev_user" && r.unsafe_acl === false)) unavailable();
    const runtime = (await c.query(RUNTIME_SQL)).rows;
    if (runtime.length !== 1 || runtime[0].runtime_present !== false) unavailable();
    if (await bind(c, digest, chosen) !== initial) deny();
    await target(c);
    return OPERATIONAL_READINESS;
  });
}
