import "server-only";

type Env = Readonly<Record<string, string | undefined>>;
export function operationalReadinessTarget(env: Env): boolean {
  // This is a local primary metadata inspection, not a production executor.
  if (env.NODE_ENV !== "development" && env.NODE_ENV !== "production") return false;
  const modes = ["OPOSSUM_AI_ACTIVATION_READINESS", "OPOSSUM_AI_COMMAND_CENTER_PREVIEW", "OPOSSUM_AI_INTEGRATED_EXECUTION"];
  if (modes.some(k => ![undefined, "", "0", "false"].includes(env[k]))) return false;
  if (Object.keys(env).some(k => (k === "OPOSSUM_TEST_MODE" || /^OPOSSUM_AIO(?:11D|13D)_/.test(k)) && !!env[k])) return false;
  try {
    const url = new URL(env.DATABASE_URL ?? "");
    return ["postgresql:", "postgres:"].includes(url.protocol) &&
      ["127.0.0.1", "localhost"].includes(url.hostname) &&
      (url.port === "" || url.port === "5432") &&
      url.pathname === "/opossum_dev" &&
      decodeURIComponent(url.username) === "opossum_dev_user" &&
      !!url.password && !url.search && !url.hash;
  } catch { return false; }
}
