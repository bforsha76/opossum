"use client";

import { Fragment, useEffect, useState, type ReactNode } from "react";

const panelLabels = {
  atAGlance: "Business Overview",
  actionCenter: "Action Center",
  quickActions: "Quick Actions",
  projectPortfolio: "Project Portfolio",
  projectGantt: "Live Project Gantt Chart",
  businessCalendar: "Business Calendar",
  recentActivity: "Recent Activity",
  aiCommand: "Intelligence Quick Access",
  moduleLauncher: "Business Modules",
  systemStatus: "System Status",
};

type PanelId = keyof typeof panelLabels;
type PanelPreference = { id: PanelId; visible: boolean; showModuleText?: boolean };

const defaults: PanelPreference[] = (Object.keys(panelLabels) as PanelId[]).map(id => ({
  id,
  visible: id !== "projectGantt",
}));

function readPreferences(key: string): PanelPreference[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    if (!Array.isArray(saved)) return defaults;
    const oldDefaults = ["moduleContext","liveBusinessOverview","atAGlance","operationalInsights","executiveSummary","systemStatus","recentActivity"];
    if (saved.length === oldDefaults.length && saved.every((p, i) => p?.id === oldDefaults[i] && p.visible === true)) return defaults;

    const preferences: PanelPreference[] = [];
    // The four AI panels now live in Intelligence. Retain the remaining
    // saved IDs, order, visibility and module text preference.
    for (const item of saved) {
      const panel = defaults.find(({ id }) => id === item?.id);
      if (panel && typeof item.visible === "boolean" && !preferences.some(({ id }) => id === panel.id)) {
        preferences.push({
          id: panel.id,
          visible: item.visible,
          ...(panel.id === "moduleLauncher" && typeof item.showModuleText === "boolean"
            ? { showModuleText: item.showModuleText }
            : {}),
        });
      }
    }
    const missing = defaults.filter(panel => !preferences.some(({ id }) => id === panel.id));
    // Put new operational panels first on upgrade, while preserving relative
    // order and visibility of all existing saved panels.
    const operational = new Set<PanelId>(["actionCenter","quickActions","projectPortfolio","businessCalendar"]);
    return [...missing.filter(panel => operational.has(panel.id)), ...preferences, ...missing.filter(panel => !operational.has(panel.id))];
  } catch {
    return defaults;
  }
}

export function useDashboardPanels(workspaceId: string, userId: string) {
  const key = `opossum.dashboard.panels.${workspaceId}.${userId}`;
  const [preferences, setPreferences] = useState(defaults);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      setPreferences(readPreferences(key));
      setReady(true);
    });
    function sync(event: StorageEvent) {
      if (event.key === key || event.key === null) {
        setPreferences(readPreferences(key));
      }
    }
    window.addEventListener("storage", sync);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("storage", sync);
    };
  }, [key]);

  function save(next: PanelPreference[]) {
    setPreferences(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
      return true;
    } catch {
      return false;
    }
  }

  function show(id: PanelId) {
    if (preferences.some(panel => panel.id === id && !panel.visible)) {
      save(preferences.map(panel => panel.id === id ? { ...panel, visible: true } : panel));
    }
  }

  // Missing preference on older saved layouts means the original labeled cards.
  const showModuleText = preferences.find(panel => panel.id === "moduleLauncher")?.showModuleText !== false;
  return { preferences, ready, save, show, showModuleText };
}

const buttonClass = "rounded-lg border border-[#416D91] px-3 py-2 text-sm text-[#E8F2FF] hover:bg-[#173B5B] disabled:opacity-40";

export default function DashboardPanels({
  layout,
  sections,
}: {
  layout: ReturnType<typeof useDashboardPanels>;
  sections: Record<PanelId, ReactNode>;
}) {
  const visible = layout.preferences.filter(panel => panel.visible);
  const compactLauncher = !layout.showModuleText && visible.some(panel => panel.id === "moduleLauncher");

  return (
    <div className={compactLauncher ? "core-dashboard-compact-shell bg-[#071525]" : "bg-[#071525]"}>
      <div className={compactLauncher ? "core-dashboard-compact-layout" : ""}>
        {compactLauncher && (
          <div key="module-rail" className="core-dashboard-module-rail">
            {sections.moduleLauncher}
          </div>
        )}
        <div key="dashboard-panels" className="core-dashboard-panel-stack min-w-0 space-y-6">
          {visible
            .filter(panel => !compactLauncher || panel.id !== "moduleLauncher")
            .map(panel => <Fragment key={panel.id}>{sections[panel.id]}</Fragment>)}
        </div>
      </div>
    </div>
  );
}

export function DashboardCustomization({ workspaceId, userId }: { workspaceId: string; userId: string }) {
  const { preferences, ready, save, showModuleText } = useDashboardPanels(workspaceId, userId);
  const [status, setStatus] = useState("");

  function persist(next: PanelPreference[], message: string) {
    setStatus(save(next) ? message : "Browser storage is unavailable. These changes may not persist.");
  }

  function move(index: number, offset: -1 | 1) {
    const next = [...preferences];
    const target = index + offset;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    persist(next, `${panelLabels[next[target].id]} moved to position ${target + 1}.`);
  }

  return (
    <div>
        <p className="text-sm text-[#A7C4DC]">Choose which CORE panels to show and arrange their order. Changes are saved in this browser for your account and current workspace.</p>
        <div className="mt-4 rounded-lg border border-[#284663] bg-[#0B2036] p-3">
          <label className="flex items-center gap-3 text-sm font-semibold text-[#E8F2FF]">
            <input
              type="checkbox"
              checked={showModuleText}
              disabled={!ready}
              aria-describedby="core-module-text-help"
              onChange={event => persist(
                preferences.map(panel => panel.id === "moduleLauncher"
                  ? { ...panel, showModuleText: event.target.checked }
                  : panel),
                event.target.checked ? "Module card text enabled." : "Compact module launcher enabled.",
              )}
            />
            Show module card text
          </label>
          <p id="core-module-text-help" className="mt-2 text-xs leading-relaxed text-[#A7C4DC]">
            Turn off to show compact icon-only cards on the right of Core. Module visibility and your saved panel order are preserved.
          </p>
        </div>
        <ul className="my-4 divide-y divide-[#284663]">
          {preferences.map((panel, index) => (
            <li key={panel.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={panel.visible}
                  disabled={!ready}
                  onChange={event => persist(preferences.map(row => row.id === panel.id ? { ...row, visible: event.target.checked } : row), "Panel visibility saved.")}
                />
                {panelLabels[panel.id]}
              </label>
              <div className="flex gap-2">
                <button type="button" className={buttonClass} aria-label={`Move ${panelLabels[panel.id]} up`} disabled={!ready || index === 0} onClick={() => move(index, -1)}>↑</button>
                <button type="button" className={buttonClass} aria-label={`Move ${panelLabels[panel.id]} down`} disabled={!ready || index === preferences.length - 1} onClick={() => move(index, 1)}>↓</button>
              </div>
            </li>
          ))}
        </ul>
        <button type="button" className={buttonClass} disabled={!ready} onClick={() => persist(defaults, "Default panel layout and module card text restored.")}>Reset layout</button>
        <p className="mt-3 min-h-5 text-sm text-[#A7C4DC]" role="status">{status}</p>
    </div>
  );
}
