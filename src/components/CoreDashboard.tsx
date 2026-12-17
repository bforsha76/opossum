"use client";

import ModuleIcon from "@/components/ui/ModuleIcon";

import { useEffect, useState } from "react";
import Link from "next/link";
import AICommandCenter from "@/components/AICommandCenter";
import DashboardPanels, { useDashboardPanels } from "@/components/DashboardPanels";



interface RecentActivityEntry {
  id: string;
  module_key: string | null;
  action: string;
  actor_user_id: string | null;
  created_at: string;
}

import { OPOSSUM_MODULES } from "@/lib/config/modules";

const modules = OPOSSUM_MODULES;

interface DashboardMetrics {
  activeProjects: number;
  openTasks: number;
  inventoryItems: number | null;
  estimates: number | null;
}

const metricCards = [
  { label: "Active Projects", key: "activeProjects", detail: "Projects currently active", color: "#60A5FA", href: "/projects" },
  { label: "Open Tasks", key: "openTasks", detail: "Unfinished tasks in active records", color: "#B49AFF", href: "/projects" },
  { label: "Inventory Items", key: "inventoryItems", detail: "Integration pending", color: "#F2B86B", href: "/inventory" },
  { label: "Estimates", key: "estimates", detail: "Integration pending", color: "#56D6C6", href: "/estimate" },
] as const;

type CoreDashboardProps = {
  workspaceId: string;
  workspaceName: string;
  userId: string;
  logoUrl?: string;
};

export default function CoreDashboard({ workspaceId, workspaceName, userId, logoUrl }: CoreDashboardProps) {
  const [systemHealth, setSystemHealth] = useState<
  "checking" | "online" | "offline"
>("checking");

 useEffect(() => {
  let mounted = true;

  async function checkSystemHealth() {
    try {
      const response = await fetch("/api/health", {
        cache: "no-store",
      });

      if (mounted) {
        setSystemHealth(response.ok ? "online" : "offline");
      }
    } catch {
      if (mounted) {
        setSystemHealth("offline");
      }
    }
  }

  void checkSystemHealth();

  return () => {
    mounted = false;
  };
}, []);

  const [metrics, setMetrics] = useState<DashboardMetrics | null>(null);
  const [metricsLoading, setMetricsLoading] = useState(true);
  const [metricsError, setMetricsError] = useState(false);
  const [recentActivity, setRecentActivity] = useState<RecentActivityEntry[]>([]);
  const [activityLoading, setActivityLoading] = useState(true);
  const [activityError, setActivityError] = useState(false);

  useEffect(() => {
    let mounted = true;
    async function loadRecentActivity() {
      try {
        const response = await fetch("/api/activity?limit=5");
        if (!response.ok) throw new Error("Unable to load recent activity.");
        const data = await response.json();
        if (!data.success || !Array.isArray(data.entries)) {
          throw new Error("Unexpected activity response.");
        }
        if (mounted) setRecentActivity(data.entries);
      } catch (error) {
        console.error("Recent activity loading failed:", error);
        if (mounted) setActivityError(true);
      } finally {
        if (mounted) setActivityLoading(false);
      }
    }
    void loadRecentActivity();
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    let mounted = true;

    async function loadMetrics() {
      setMetricsLoading(true);
      setMetricsError(false);
      setMetrics(null);
      try {
        const response = await fetch(
          `/api/dashboard/metrics?workspaceId=${encodeURIComponent(workspaceId)}`,
          { credentials: "same-origin", cache: "no-store" }
        );
        if (!response.ok) throw new Error(`Metrics request failed: ${response.status}`);
        const data: unknown = await response.json();
        if (!data || typeof data !== "object" || !("success" in data) ||
            !("metrics" in data) || data.success !== true ||
            !data.metrics || typeof data.metrics !== "object") {
          throw new Error("Unexpected metrics response.");
        }
        const values = data.metrics as Record<string, unknown>;
        if (typeof values.activeProjects !== "number" ||
            typeof values.openTasks !== "number") {
          throw new Error("Invalid metrics values.");
        }
        if (mounted) {
          setMetrics({
            activeProjects: values.activeProjects,
            openTasks: values.openTasks,
            inventoryItems: typeof values.inventoryItems === "number" ? values.inventoryItems : null,
            estimates: typeof values.estimates === "number" ? values.estimates : null,
          });
        }
      } catch (error) {
        console.error("Dashboard metrics loading failed:", error);
        if (mounted) setMetricsError(true);
      } finally {
        if (mounted) setMetricsLoading(false);
      }
    }

    void loadMetrics();
    return () => { mounted = false; };
  }, [workspaceId]);

  async function handleLogout() {
    try {
      const response = await fetch("/api/auth/logout", {
        method: "POST",
        credentials: "same-origin",
      });
      if (!response.ok) throw new Error("Logout failed.");
      window.location.replace("/login");
    } catch (error) {
      console.error("Logout error:", error);
      alert("Unable to log out. Please try again.");
    }
  }

  const panelLayout = useDashboardPanels(workspaceId, userId);

  const atAGlance = (
    <section aria-labelledby="overview-heading" className="rounded-2xl border border-[#28577A] bg-[#10263E] p-6">
          <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#72C6E8]">At a glance</p>
              <h2 id="overview-heading" className="mt-1 text-xl font-semibold">Business Overview</h2>
            </div>
            <span className="text-xs text-[#8EACC6]">{metricsLoading ? "Loading workspace metrics..." : metricsError ? "Metrics unavailable" : "Workspace data"}</span>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {metricCards.map((item) => {
              const value = metrics?.[item.key];
              const display = metricsLoading
                ? "Loading..."
                : metricsError
                  ? "Unavailable"
                  : value === null || value === undefined
                    ? "Not connected"
                    : value.toLocaleString();
              return (
                <Link
  key={item.key}
  href={item.href}
  className="group relative overflow-hidden rounded-2xl border border-[#244462] bg-[#10263E] p-5 transition-all duration-300 hover:-translate-y-1 hover:border-[#4C7599] hover:bg-[#15304D]"
  style={{
    boxShadow: `inset 0 3px 0 ${item.color}80, 0 0 20px ${item.color}12`,
  }}
>
                  <div className="mb-5 flex items-center justify-between">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: item.color, boxShadow: `0 0 14px ${item.color}80` }} />
                    <span className="text-xs text-[#7898B4] transition group-hover:text-[#BDD8ED]">↗</span>
                  </div>
                  {/* Decorative geometric wave */}
<div
  aria-hidden="true"
  className="pointer-events-none absolute bottom-0 right-0 h-24 w-40 opacity-60"
>
  <svg
    viewBox="0 0 160 96"
    fill="none"
    className="h-full w-full"
  >
    {Array.from({ length: 7 }, (_, index) => (
      <path
        key={index}
        d={`M -20 ${65 + index * 7}
            C 30 ${10 + index * 7},
              70 ${110 - index * 4},
              110 ${45 + index * 5}
            S 160 ${20 + index * 6},
              190 ${60 + index * 5}`}
        stroke={item.color}
        strokeWidth="1.2"
        opacity={0.15 + index * 0.08}
      />
    ))}
  </svg>
</div>
<div className="relative z-10">
  <p className="text-sm font-medium tracking-wide text-[#B8D0E5]">
    {item.label}
  </p>

  <p
    aria-live="polite"
    className="mt-3 text-3xl font-bold tracking-tight text-white"
    style={{
      textShadow: `0 0 20px ${item.color}35`,
    }}
  >
    {display}
  </p>

  <p className="mt-3 text-xs font-medium text-[#91ACC5]">
    {item.detail}
  </p>
</div>                </Link>
              );
            })}
          </div>
        </section>
  );

  const systemStatus = (
    <section
  id="system-status"
  className="scroll-mt-8 rounded-2xl border border-[#28577A] bg-[#10263E] p-6 shadow-[0_8px_32px_rgba(0,0,0,0.2)]"
>
  <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
    <div>
      <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#72C6E8]">
        Platform Monitoring
      </p>

      <h2 className="mt-2 text-2xl font-semibold text-white">
        System Status
      </h2>

      <p className="mt-2 text-sm text-[#91ACC5]">
        Current application and database connectivity.
      </p>
    </div>

    <span className="rounded-full border border-[#28577A] bg-[#0B2036] px-4 py-2 text-xs font-semibold text-[#9BD6F2]">
      OPOSSUM CORE · V0.1
    </span>
  </div>

  <div className="grid gap-4 sm:grid-cols-2">
    <div className="rounded-xl border border-[#284663] bg-[#0B2036] p-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-[#E8F2FF]">
            Application &amp; Database
          </p>

          <p className="mt-2 text-xs text-[#91ACC5]">
            Combined health-check endpoint
          </p>
        </div>

        <span
          aria-hidden="true"
          className={`h-3 w-3 shrink-0 rounded-full ${
            systemHealth === "online"
              ? "bg-[#34D399] shadow-[0_0_14px_rgba(52,211,153,0.65)]"
              : systemHealth === "offline"
                ? "bg-[#F87171] shadow-[0_0_14px_rgba(248,113,113,0.5)]"
                : "bg-[#FBBF24]"
          }`}
        />
      </div>

      <p
        aria-live="polite"
        className="mt-5 text-sm font-semibold text-[#B8D0E5]"
      >
        {systemHealth === "online"
          ? "Operational"
          : systemHealth === "offline"
            ? "Unavailable"
            : "Checking..."}
      </p>
    </div>

    <div className="rounded-xl border border-[#284663] bg-[#0B2036] p-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-[#E8F2FF]">
            AI Services
          </p>

          <p className="mt-2 text-xs text-[#91ACC5]">
            Independent health monitoring not connected
          </p>
        </div>

        <span
          aria-hidden="true"
          className="h-3 w-3 shrink-0 rounded-full bg-[#64748B]"
        />
      </div>

      <p className="mt-5 text-sm font-semibold text-[#94A3B8]">
        Not monitored
      </p>
    </div>
  </div>
</section>
  );

  const activityPanel = (
    <section id="activity" className="scroll-mt-8 rounded-2xl border border-[#284663] bg-[#10263E] p-6">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-semibold">Recent Activity</h2>
              <p className="mt-1 text-sm text-[#9BB6CE]">Latest recorded business operations.</p>
            </div>
            <Link href="/activity" className="rounded-xl border border-[#3B5C7B] px-4 py-2 text-sm font-medium text-[#9BD6F2] transition hover:bg-[#1B3A56]">View All Activity →</Link>
          </div>
          {activityLoading ? (
            <p className="py-6 text-center text-sm text-[#9BB6CE]">Loading recent activity...</p>
          ) : activityError ? (
            <p className="py-6 text-center text-sm text-[#E6B4A5]">Recent activity is temporarily unavailable.</p>
          ) : recentActivity.length === 0 ? (
            <p className="py-6 text-center text-sm text-[#9BB6CE]">No recent activity recorded.</p>
          ) : (
            <div className="divide-y divide-[#284663]">
              {recentActivity.map((entry) => (
                <div key={entry.id} className="flex flex-wrap items-center justify-between gap-3 py-4">
                  <div>
                    <p className="text-sm font-semibold">{entry.action.replaceAll(".", " ").replace(/\b\w/g, (letter) => letter.toUpperCase())}</p>
                    <p className="mt-1 text-xs text-[#8EACC6]">{entry.module_key ?? "System"}</p>
                  </div>
                  <time dateTime={entry.created_at} className="text-xs text-[#8EACC6]">{new Date(entry.created_at).toLocaleString()}</time>
                </div>
              ))}
            </div>
          )}
        </section>
  );

  return (
    <main className="min-h-screen bg-[#071525] text-[#E8F2FF]">
      <header className="flex min-h-[76px] flex-wrap items-center justify-between gap-4 border-b border-[#1C4264] bg-[#091B30] px-6 py-4 shadow-[0_4px_24px_rgba(0,0,0,0.15)] sm:px-10">
<div className="flex flex-col justify-center">
  <p className="text-[11px] font-semibold uppercase tracking-[0.23em] text-[#6BC6EA]">
    OPOSSUM / CORE
  </p>

  <h1 className="mt-1 text-2xl font-semibold tracking-tight text-[#E8F2FF]">
    Workspace Overview
  </h1>

  <div
    aria-hidden="true"
    className="mt-2 h-[2px] w-28 rounded-full bg-gradient-to-r from-[#38BDF8] via-[#67D9FF] to-transparent shadow-[0_0_12px_rgba(56,189,248,0.5)]"
  />
</div>
        <div className="flex items-center gap-3">
          <span className="rounded-full border border-[#34516C] bg-[#132B43] px-4 py-2 text-xs font-semibold text-[#B9D0E6]">VERSION 0.1</span>
          <button type="button" onClick={handleLogout} className="rounded-full border border-[#3C6283] bg-[#183956] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#275277]">Log Out</button>
        </div>
      </header>

      <div className="mx-auto max-w-7xl space-y-9 px-5 py-8 sm:px-10">
        <section className="relative overflow-hidden rounded-3xl border border-[#284D70] bg-gradient-to-br from-[#132D4B] via-[#102740] to-[#0B2036] p-7 shadow-[0_12px_40px_rgba(0,0,0,0.18)] sm:p-9">
          <div aria-hidden="true" className="pointer-events-none absolute -right-20 -top-28 h-72 w-72 rounded-full bg-[#2873A8]/20 blur-3xl" />
          {/* OPOSSUM CORE — GEOMETRIC WAVE */}
<div
  aria-hidden="true"
  className="pointer-events-none absolute inset-y-0 right-0 hidden w-[55%] overflow-hidden md:block"
>
  <svg
    viewBox="0 0 600 300"
    preserveAspectRatio="xMidYMid slice"
    className="h-full w-full"
    fill="none"
  >
    <defs>
      <linearGradient id="opossumWave" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.05" />
        <stop offset="50%" stopColor="#38BDF8" stopOpacity="0.65" />
        <stop offset="100%" stopColor="#67E8F9" stopOpacity="0.15" />
      </linearGradient>

      <filter id="opossumGlow">
        <feGaussianBlur stdDeviation="3" />
      </filter>
    </defs>

    {Array.from({ length: 18 }, (_, index) => {
      const offset = index * 11;

      return (
        <path
          key={index}
          d={`M -50 ${180 + offset}
              C 100 ${40 + offset},
                200 ${280 - offset},
                350 ${120 + offset}
              S 550 ${80 + offset},
                700 ${160 + offset}`}
          stroke="url(#opossumWave)"
          strokeWidth="1.2"
          opacity={0.25 + index * 0.025}
        />
      );
    })}

    <path
      d="M -50 180 C 100 40, 200 280, 350 120 S 550 80, 700 160"
      stroke="#38BDF8"
      strokeWidth="2"
      opacity="0.5"
      filter="url(#opossumGlow)"
    />
  </svg>
</div>
          <div className="relative grid items-center gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(12rem,16rem)]">
            <div>
            <p className="text-xs font-semibold uppercase tracking-[0.24em] text-[#79D4D2]">Optimized Processes &amp; Smart Management</p>
            <h2 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">Welcome to OPOSSUM CORE</h2>
            <p className="mt-4 max-w-2xl text-sm leading-7 text-[#BFD3E6]">Your connected workspace for projects, knowledge, operations, and the capabilities we are building next.</p>
            <p className="mt-2 text-sm font-medium text-[#8AC8E8]">One ecosystem. Infinite possibilities.</p>
            <div className="mt-7 flex flex-wrap gap-3">
              <Link href="/projects" className="rounded-xl bg-[#6BC6EA] px-5 py-3 text-sm font-semibold text-[#082037] transition hover:bg-[#92D9F2]">Open Projects →</Link>
              <a href="#modules" className="rounded-xl border border-[#4C7292] px-5 py-3 text-sm font-semibold text-white transition hover:bg-white/10">Explore Modules</a>
              <a href="#assistant" className="rounded-xl border border-[#4C7292] px-5 py-3 text-sm font-semibold text-white transition hover:bg-white/10">AI Command Center</a>
            </div>
            </div>
            {logoUrl ? (
              <img src={logoUrl} alt={workspaceName} className={`mx-auto max-w-full object-contain ${/^Fibonatree\b/i.test(workspaceName) ? "h-48 brightness-0 invert" : "h-24"}`} />
            ) : (
              <p className="text-center text-lg font-semibold text-white">{workspaceName}</p>
            )}
          </div>
        </section>

        <section aria-labelledby="quick-actions-heading" className="rounded-2xl border border-[#284663] bg-[#10263E] p-6">
          <div className="mb-5">
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#72C6E8]">Get things done</p>
            <h2 id="quick-actions-heading" className="mt-1 text-xl font-semibold">Quick Actions</h2>
            <p className="mt-2 text-sm text-[#91ACC5]">Jump directly into the existing creation workflows.</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <Link href="/projects?action=new-project" className="rounded-xl border border-[#416D91] bg-[#173B5B] px-5 py-4 text-sm font-semibold text-[#E8F2FF] transition hover:bg-[#235075]">＋ New Project →</Link>
            <Link href="/projects?action=new-task" className="rounded-xl border border-[#416D91] bg-[#173B5B] px-5 py-4 text-sm font-semibold text-[#E8F2FF] transition hover:bg-[#235075]">＋ New Task →</Link>
            <Link href="/knowledge" className="rounded-xl border border-[#416D91] bg-[#173B5B] px-5 py-4 text-sm font-semibold text-[#E8F2FF] transition hover:bg-[#235075]">＋ Add Knowledge →</Link>
          </div>
        </section>

        <section id="modules" className="scroll-mt-8">
          <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#72C6E8]">Capability Architecture</p>
              <h2 className="mt-1 text-2xl font-semibold">Module Registry</h2>
            </div>
            <span className="rounded-full border border-[#2B4D6B] bg-[#10263E] px-3 py-1 text-xs text-[#A7C4DC]">{modules.length} business modules</span>
          </div>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {modules.map((module) => (
              <Link
  key={module.code}
  href={module.href}
  className="group relative overflow-hidden rounded-2xl border border-[#28577A] bg-gradient-to-br from-[#102B46] via-[#10263E] to-[#091C30] p-6 transition-all duration-300 hover:-translate-y-1 hover:border-[#38BDF8] hover:shadow-[0_8px_30px_rgba(56,189,248,0.15)]"
>
                <div className="flex items-start justify-between gap-3">
                  <span
  className="flex h-12 w-12 items-center justify-center rounded-xl text-2xl transition-all duration-300 group-hover:scale-110"
  style={{
    color: module.color,
    backgroundColor: `${module.color}1C`,
    border: `1px solid ${module.color}55`,
    boxShadow: `0 0 18px ${module.color}25`,
  }}
>
  <ModuleIcon moduleKey={module.key} size={28} />
</span>
                 <span
  className="
    inline-flex items-center gap-2 rounded-full
    border border-[#28577A]
    bg-[#102B46]
    px-3 py-1.5
    text-xs font-semibold
    text-[#B9DDF2]
    shadow-[inset_0_0_12px_rgba(56,189,248,0.06)]
  "
>
  <span
    aria-hidden="true"
    className="h-1.5 w-1.5 rounded-full bg-[#38BDF8]"
  />
  {module.status}
</span>
                </div>
                <h3 className="mt-5 text-lg font-semibold" style={module.key === "maker" ? { color: module.color } : undefined}>{module.name}</h3>
                <p className="mt-2 min-h-12 text-sm leading-6 text-[#9BB6CE]">{module.description}</p>
                <div className="mt-5 flex items-center justify-between border-t border-[#284663] pt-4">
                  <span className="text-xs text-[#7595B0]">MODULE {module.code}</span>
                  <span className="text-sm font-semibold transition group-hover:translate-x-1" style={{ color: module.color }}>Open Module →</span>
                </div>
              </Link>
            ))}
          </div>
        </section>

        <section id="assistant" className="scroll-mt-8">
          <div className="mb-5">
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#72C6E8]">Intelligent Operations</p>
            <h2 className="mt-1 text-2xl font-semibold">AI Command Center</h2>
            <p className="mt-2 text-sm text-[#91ACC5]">Your existing command interface, integrated into the CORE workspace.</p>
          </div>
          <AICommandCenter
            workspaceId={workspaceId}
            onShowLiveOverview={() => panelLayout.show("liveBusinessOverview")}
            renderPanels={commandPanels => (
              <DashboardPanels
                layout={panelLayout}
                sections={{
                  ...commandPanels,
                  atAGlance,
                  systemStatus,
                  recentActivity: activityPanel,
                }}
              />
            )}
          />
        </section>
        <footer className="border-t border-[#244462] py-6 text-xs text-[#7797B2]">OPOSSUM CORE · Modular by Design · Built to Grow</footer>
      </div>
    </main>
  );
}
