"use client";

import { Fragment, useEffect, useState, type ReactNode } from "react";

const panelLabels = {
  moduleContext: "Module Context",
  liveBusinessOverview: "Live Business Overview",
  atAGlance: "At a Glance",
  operationalInsights: "Operational Insights",
  executiveSummary: "Executive Operational Summary",
  systemStatus: "System Status",
  recentActivity: "Recent Activity",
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
    return [...preferences, ...defaults.filter(panel => !preferences.some(({ id }) => id === panel.id))];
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
    return () => cancelAnimationFrame(frame);
  }, [key]);

  function save(next: PanelPreference[]) {
    setPreferences(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // The current page still supports customization when storage is unavailable.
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
  const { preferences, ready, save } = layout;
  const [status, setStatus] = useState("");

  function move(index: number, offset: -1 | 1) {
    const next = [...preferences];
    const target = index + offset;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    save(next);
    setStatus(`${panelLabels[next[target].id]} moved to position ${target + 1}.`);
  }

  return (
    <div className="space-y-6 bg-[#071525]">
      {preferences.filter(panel => panel.visible).map(panel => (
        <Fragment key={panel.id}>{sections[panel.id]}</Fragment>
      ))}
      <details className="rounded-xl border border-[#284663] bg-[#10263E] p-4">
        <summary className="w-fit cursor-pointer font-semibold text-[#9BD6F2]">Customize dashboard</summary>
        <p className="mt-3 text-sm text-[#A7C4DC]">Choose which panels to show and move them into the order you prefer. Your settings are saved in this browser.</p>
        <p className="sr-only" role="status">{status}</p>
        <ul className="my-4 divide-y divide-[#284663]">
          {preferences.map((panel, index) => (
            <li key={panel.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={panel.visible}
                  disabled={!ready}
                  onChange={event => save(preferences.map(row => row.id === panel.id ? { ...row, visible: event.target.checked } : row))}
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
        <button type="button" className={buttonClass} disabled={!ready} onClick={() => { save(defaults); setStatus("Default panel layout restored."); }}>Reset layout</button>
      </details>
    </div>
  );
}
