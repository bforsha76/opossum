"use client";

import { Fragment, useEffect, useState, type ReactNode } from "react";

const panelLabels = {
  atAGlance: "Business Overview",
  actionCenter: "Action Center",
  quickActions: "Quick Actions",
  projectPortfolio: "Project Portfolio",
  businessCalendar: "Business Calendar",
  recentActivity: "Recent Activity",
  aiCommand: "AI Command Center",
  moduleLauncher: "Business Modules",
  moduleContext: "Module Context",
  liveBusinessOverview: "Live Business Overview",
  operationalInsights: "Operational Insights",
  executiveSummary: "Executive Operational Summary",
  systemStatus: "System Status",
};

type PanelId = keyof typeof panelLabels;
type PanelPreference = { id: PanelId; visible: boolean };

const defaults: PanelPreference[] = (Object.keys(panelLabels) as PanelId[]).map(id => ({
  id,
  visible: true,
}));

function readPreferences(key: string): PanelPreference[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    if (!Array.isArray(saved)) return defaults;

    const preferences: PanelPreference[] = [];
    for (const item of saved) {
      const panel = defaults.find(({ id }) => id === item?.id);
      if (panel && typeof item.visible === "boolean" && !preferences.some(({ id }) => id === panel.id)) {
        preferences.push({ id: panel.id, visible: item.visible });
      }
    }
    const oldDefaults = ["moduleContext","liveBusinessOverview","atAGlance","operationalInsights","executiveSummary","systemStatus","recentActivity"];
    if (preferences.length === oldDefaults.length && preferences.every((p, i) => p.id === oldDefaults[i] && p.visible)) return defaults;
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

  return { preferences, ready, save, show };
}

const buttonClass = "rounded-lg border border-[#416D91] px-3 py-2 text-sm text-[#E8F2FF] hover:bg-[#173B5B] disabled:opacity-40";

export default function DashboardPanels({
  layout,
  sections,
}: {
  layout: ReturnType<typeof useDashboardPanels>;
  sections: Record<PanelId, ReactNode>;
}) {
  return (
    <div className="space-y-6 bg-[#071525]">
      {layout.preferences.filter(panel => panel.visible).map(panel => (
        <Fragment key={panel.id}>{sections[panel.id]}</Fragment>
      ))}
    </div>
  );
}

export function DashboardCustomization({ workspaceId, userId }: { workspaceId: string; userId: string }) {
  const { preferences, ready, save } = useDashboardPanels(workspaceId, userId);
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
        <button type="button" className={buttonClass} disabled={!ready} onClick={() => persist(defaults, "Default panel layout restored.")}>Reset layout</button>
        <p className="mt-3 min-h-5 text-sm text-[#A7C4DC]" role="status">{status}</p>
    </div>
  );
}
