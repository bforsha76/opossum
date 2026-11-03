"use client";

import { useEffect, useState } from "react";
import OpossumBrand from "@/components/OpossumBrand";
import AICommandCenter from "@/components/AICommandCenter";
interface RecentActivityEntry {
  id: string;
  module_key: string | null;
  action: string;
  actor_user_id: string | null;
  created_at: string;
}
const modules = [
  {
    name: "Projects",
    code: "01",
    description: "Organize objectives, tasks, and project progress.",
    status: "Foundation",
    href: "/projects",
  },
  {
    name: "Knowledge",
    code: "02",
    description: "Bring business documents and knowledge together.",
    status: "Planned",
    href: "/knowledge",
  },
  {
    name: "Estimates",
    code: "03",
    description: "Develop material calculations and project estimates.",
    status: "Planned",
    href: "/estimate",
  },
  {
    name: "Inventory",
    code: "04",
    description: "Track materials, stock, and shop resources.",
    status: "Planned",
    href: "/inventory",
  },
  {
    name: "Maker",
    code: "05",
    description: "Connect designs, fabrication, and manufacturing.",
    status: "Planned",
    href: "/maker",
  },
  {
    name: "Market",
    code: "06",
    description: "Support products, sales, and customer activity.",
    status: "Planned",
    href: "/market",
  },
];

export default function Home() {
  const [recentActivity, setRecentActivity] = useState<RecentActivityEntry[]>([]);
  const [activityLoading, setActivityLoading] = useState(true);

  useEffect(() => {
    async function loadRecentActivity() {
      try {
        const response = await fetch("/api/activity?limit=5");

        if (!response.ok) {
          throw new Error("Unable to load recent activity.");
        }

        const data = await response.json();

        if (data.success) {
          setRecentActivity(data.entries);
        }
      } catch (error) {
        console.error("Recent activity loading failed:", error);
      } finally {
        setActivityLoading(false);
      }
    }

    void loadRecentActivity();
  }, []);

  return (
    <main className="min-h-screen bg-[#f5f4ef] text-[#242820]">
      <aside className="fixed inset-y-0 left-0 hidden w-64 border-r border-[#deded3] bg-[#eeeee6] p-6 lg:flex lg:flex-col">
        <div className="mb-12">
          <div className="text-xs font-semibold uppercase tracking-[0.3em] text-[#777c6c]">
            Modular intelligence
          </div>
          <OpossumBrand subtitle="CORE workspace · v0.1" />
        </div>

        <div className="mb-3 text-xs font-semibold uppercase tracking-[0.2em] text-[#85897d]">
          Workspace
        </div>

        <nav className="space-y-2">
          <a
            href="#overview"
            className="block rounded-xl bg-[#dfe4d5] px-4 py-3 text-sm font-semibold"
          >
            ◈ &nbsp; Overview
          </a>
          <a
            href="#modules"
            className="block rounded-xl px-4 py-3 text-sm text-[#60665a] hover:bg-white/70"
          >
            ◫ &nbsp; Modules
          </a>
          <a
            href="#assistant"
            className="block rounded-xl px-4 py-3 text-sm text-[#60665a] hover:bg-white/70"
          >
            ◉ &nbsp; AI Command
          </a>
          <a
            href="#activity"
            className="block rounded-xl px-4 py-3 text-sm text-[#60665a] hover:bg-white/70"
          >
            ↗ &nbsp; Activity
          </a>
        </nav>

        <div className="mt-auto rounded-2xl border border-[#d8dacc] bg-[#f8f8f3] p-4">
          <div className="flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-[#81956b]" />
            <span className="text-xs font-semibold uppercase tracking-wider">
              Local development
            </span>
          </div>
          <p className="mt-3 text-xs leading-5 text-[#74796d]">
            Your workspace is running locally. AI integrations and business
            connections have not been enabled yet.
          </p>
        </div>
      </aside>

      <div className="lg:ml-64">
        <header className="flex items-center justify-between border-b border-[#deded3] bg-[#f9f8f4] px-6 py-5 sm:px-10">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#818577]">
              Opossum / Core
            </p>
            <h2 className="mt-1 text-lg font-semibold">
              Workspace overview
            </h2>
          </div>

          <div className="flex items-center gap-3">
            <div className="rounded-full border border-[#d8dacc] px-4 py-2 text-xs font-medium text-[#666c5d]">
              VERSION 0.1
            </div>

            <button
              type="button"
              onClick={async () => {
                try {
                  const response = await fetch("/api/auth/logout", {
                    method: "POST",
                    credentials: "same-origin",
                  });

                  if (!response.ok) {
                    throw new Error("Logout failed.");
                  }

                  window.location.replace("/login");
                } catch (error) {
                  console.error("Logout error:", error);
                  alert("Unable to log out. Please try again.");
                }
              }}
              className="rounded-full border border-[#c8cec0] bg-[#e8ebdf] px-4 py-2 text-xs font-semibold text-[#536448] transition hover:bg-[#dce3d2]"
            >
              Log Out
            </button>
          </div>
        </header>

        <div className="mx-auto max-w-7xl px-6 py-10 sm:px-10">
          

          <section className="mb-12 grid gap-4 sm:grid-cols-3">
            <div className="rounded-2xl border border-[#deded3] bg-white/70 p-5">
              <p className="text-sm text-[#777c70]">Platform</p>
              <p className="mt-3 text-2xl font-semibold">CORE</p>
              <p className="mt-2 text-xs text-[#85897c]">
                Shared intelligence foundation
              </p>
            </div>
            <div className="rounded-2xl border border-[#deded3] bg-white/70 p-5">
              <p className="text-sm text-[#777c70]">Architecture</p>
              <p className="mt-3 text-2xl font-semibold">Modular</p>
              <p className="mt-2 text-xs text-[#85897c]">
                Expand capabilities independently
              </p>
            </div>
            <div className="rounded-2xl border border-[#deded3] bg-white/70 p-5">
              <p className="text-sm text-[#777c70]">Execution</p>
              <p className="mt-3 text-2xl font-semibold">Human-guided</p>
              <p className="mt-2 text-xs text-[#85897c]">
                Permissions, approvals, and oversight
              </p>
            </div>
          </section>

          <section id="modules" className="mb-14">
            <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#818577]">
                  Capability architecture
                </p>
                <h2 className="mt-2 text-2xl font-semibold">Module registry</h2>
              </div>
              <span className="text-sm text-[#85897c]">
                Initial concept · 6 modules
              </span>
            </div>

            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {modules.map((module) => (
  <a
    key={module.code}
    href={module.href}
    className="block rounded-2xl border border-[#deded3] bg-white/70 p-5 transition hover:-translate-y-0.5 hover:border-[#aab39a] hover:bg-white"
  >
    <div className="mb-6 flex items-center justify-between">
      <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#e8ebdf] text-sm font-semibold text-[#647251]">
        {module.code}
      </span>

      <span className="rounded-full bg-[#f0f0e9] px-3 py-1 text-xs text-[#777c70]">
        {module.status}
      </span>
    </div>

    <h3 className="text-lg font-semibold">{module.name}</h3>

    <p className="mt-2 min-h-12 text-sm leading-6 text-[#777c70]">
      {module.description}
    </p>

    <div className="mt-4 text-xs font-medium text-[#647251]">
      Open module →
    </div>
  </a>
))}
            </div>
          </section>

<AICommandCenter />

<section id="activity" className="mb-8">
  <div className="rounded-2xl border border-[#deded3] bg-white/70 p-6">
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 className="text-lg font-semibold">Recent Activity</h2>
        <p className="mt-1 text-sm text-[#777c70]">
          Your latest business operations and recorded changes.
        </p>
      </div>

      <a
        href="/activity"
        className="rounded-xl border border-[#deded3] bg-white px-4 py-2 text-sm font-medium text-[#647251] transition hover:bg-[#f0f1e9]"
      >
        View all activity →
      </a>
    </div>

    {activityLoading ? (
      <p className="py-6 text-center text-sm text-[#777c70]">
        Loading recent activity...
      </p>
    ) : recentActivity.length === 0 ? (
      <p className="py-6 text-center text-sm text-[#777c70]">
        No recent activity recorded.
      </p>
    ) : (
      <div className="divide-y divide-[#e8e8df]">
        {recentActivity.map((entry) => (
          <div
            key={entry.id}
            className="flex flex-wrap items-center justify-between gap-3 py-4"
          >
            <div>
              <p className="text-sm font-semibold">
                {entry.action
                  .replaceAll(".", " ")
                  .replace(/\b\w/g, (letter) => letter.toUpperCase())}
              </p>
              <p className="mt-1 text-xs text-[#777c70]">
                {entry.module_key ?? "System"}
              </p>
            </div>

            <time className="text-xs text-[#85897c]">
              {new Date(entry.created_at).toLocaleString()}
            </time>
          </div>
        ))}
      </div>
    )}
  </div>
</section>

          <footer className="border-t border-[#deded3] py-6 text-xs text-[#85897c]">
            OPOSSUM CORE · Modular by design · Built to grow
          </footer>
        </div>
      </div>
    </main>
  );
}
