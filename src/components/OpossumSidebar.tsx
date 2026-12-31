"use client";

import Link from "next/link";
import { moduleKeys } from "./ModuleShortcuts";
import { usePathname } from "next/navigation";
import { useState } from "react";

import OpossumBrand from "@/components/OpossumBrand";
import { WorkspaceSwitcher } from "@/components/WorkspaceControls";
import ModuleIcon from "@/components/ui/ModuleIcon";
import { INTELLIGENCE_MODULE, OPOSSUM_MODULES, SUPPLY_CHAIN_SECTIONS, isIntelligencePath, isModulePath, moduleShortcut, topLevelModuleForPath } from "@/lib/config/modules";

// Presentation-only sorting: use the same order as Core and the keyboard shortcuts.
const SIDEBAR_MODULES = [...OPOSSUM_MODULES].sort((a, b) => moduleShortcut(a) - moduleShortcut(b));

function SectionTitle({
  title,
  expanded,
  onClick,
}: {
  title: string;
  expanded: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={expanded}
      className="flex w-full items-center justify-between rounded-lg px-2 py-2 text-left text-[10px] font-semibold uppercase tracking-[0.2em] text-[#9FB5CB] transition hover:bg-[#294A70]"
    >
      <span>{title}</span>
      <span className="text-sm">{expanded ? "−" : "+"}</span>
    </button>
  );
}

export default function OpossumSidebar() {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  const [showNotifications, setShowNotifications] = useState(true);
  const intelligenceActive = isIntelligencePath(pathname ?? "");

  return (
    <aside className={`flex w-full shrink-0 flex-col border-b border-[#294A70] bg-[#08182B] p-5 text-[#DCE6F0] md:sticky md:top-0 md:h-screen md:overflow-y-auto md:border-b-0 md:border-r ${collapsed ? "md:w-20" : "md:w-64"}`}>
      <button
        type="button"
        onClick={() => setCollapsed(!collapsed)}
        aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        aria-expanded={!collapsed}
        className="mb-5 hidden h-9 w-9 self-end rounded-lg border border-[#294A70] bg-[#142B45] text-[#76C7FF] hover:bg-[#294A70] md:block"
      >
        ☰
      </button>

      <Link href="/" {...moduleKeys("/","Core Dashboard")} aria-label="OPSM CORE home" className="mb-6 block">
        <div className={collapsed ? "md:hidden" : ""}><OpossumBrand subtitle="" /></div>
        {collapsed && <span aria-hidden="true" className="hidden text-center text-[10px] font-semibold text-[#76C7FF] md:block">OPSM</span>}
      </Link>

      <WorkspaceSwitcher collapsed={collapsed} />

      <nav aria-label="Intelligence layer" className="mb-4 space-y-1">
        <h2 className={`px-2 pb-1 text-[10px] font-semibold uppercase tracking-[0.2em] text-[#9FB5CB] ${collapsed ? "md:sr-only" : ""}`}>Intelligence Layer</h2>
        <Link href={INTELLIGENCE_MODULE.href}
          {...moduleKeys(INTELLIGENCE_MODULE.href, INTELLIGENCE_MODULE.name)}
          aria-label="Intelligence"
          aria-current={intelligenceActive ? (pathname === INTELLIGENCE_MODULE.href ? "page" : "location") : undefined}
          className={`flex min-w-0 items-center gap-3 rounded-xl border border-[#505760] bg-gradient-to-br from-[#272B31] via-[#16191D] to-[#08090B] py-2.5 text-sm font-semibold text-[#C1CBD6] shadow-[0_4px_12px_rgba(0,0,0,0.30)] transition hover:border-[#C1CBD6] focus-visible:outline-2 focus-visible:outline-[#C1CBD6] ${collapsed ? "px-3 md:justify-center md:px-0" : "px-3"} ${intelligenceActive ? "ring-1 ring-[#C1CBD6]/40" : ""}`}
          style={{ borderLeft: `2px solid ${INTELLIGENCE_MODULE.color}` }}>
          <span className="shrink-0" style={{ color: INTELLIGENCE_MODULE.color }}><ModuleIcon moduleKey={INTELLIGENCE_MODULE.key} size={23} /></span>
          <span className={`min-w-0 flex-1 truncate ${collapsed ? "md:sr-only" : ""}`}>{INTELLIGENCE_MODULE.name}</span>
          <kbd aria-hidden="true" className={`text-[10px] font-medium text-[#A4ADB8] ${collapsed ? "md:hidden" : ""}`}>I</kbd>
        </Link>
      </nav>

      <nav aria-label="Business modules" className="space-y-1">
        <h2 className={`px-2 pb-1 text-[10px] font-semibold uppercase tracking-[0.2em] text-[#9FB5CB] ${collapsed ? "md:sr-only" : ""}`}>Business Modules</h2>
        {SIDEBAR_MODULES.map(module => {
          const active = topLevelModuleForPath(pathname ?? "")?.key === module.key;
          return (
            <div key={module.href}>
            <Link
              href={module.href}
              {...moduleKeys(module.href,module.name)}
              aria-label={module.name}
              aria-current={active ? (pathname === module.href ? "page" : "location") : undefined}
              className={`flex min-w-0 items-center gap-3 rounded-xl py-2.5 text-sm transition hover:bg-[#294A70] ${collapsed ? "px-3 md:justify-center md:px-0" : "px-3"} ${active ? "bg-[#173B5C]" : ""}`}
              style={{ borderLeft: `3px solid ${active ? module.color : "transparent"}` }}
            >
              <span className="shrink-0" style={{ color: module.color }}><ModuleIcon moduleKey={module.key} size={23} /></span>
              <span className={`truncate ${collapsed ? "md:sr-only" : ""}`}>{module.name}</span>
            </Link>
            {module.key === "supply-chain" && active && (
              <div className={`ml-5 mt-1 space-y-1 border-l border-[#315477] pl-2 ${collapsed ? "md:hidden" : ""}`}>
                {SUPPLY_CHAIN_SECTIONS.map(section => (
                  <Link key={section.key} href={section.href}
                    aria-current={isModulePath(pathname ?? "", section.href) ? "location" : undefined}
                    className={`block rounded-lg px-3 py-2 text-sm hover:bg-[#294A70] ${isModulePath(pathname ?? "", section.href) ? "bg-[#173B5C] text-[#E8F2FF]" : "text-[#A9C3D9]"}`}>
                    {section.name}
                  </Link>
                ))}
              </div>
            )}
            </div>
          );
        })}
      </nav>
      <nav aria-label="Preferences" className="mt-5 border-t border-[#294A70] pt-3">
        <Link href="/preferences" title="Preferences" aria-label="Preferences"
          aria-current={pathname === "/preferences" ? "page" : pathname === "/workspaces" ? "location" : undefined}
          className={`flex min-w-0 items-center gap-3 rounded-xl py-2.5 text-sm transition hover:bg-[#294A70] ${collapsed ? "px-3 md:justify-center md:px-0" : "px-3"} ${pathname === "/preferences" || pathname === "/workspaces" ? "bg-[#173B5C] text-[#E8F2FF]" : ""}`}>
          <span aria-hidden="true" className="shrink-0 text-[23px] leading-none text-[#76C7FF]">⚙</span>
          <span className={collapsed ? "md:sr-only" : ""}>Preferences</span>
        </Link>
      </nav>

      <div className={`mt-5 border-t border-[#294A70] pt-3 ${collapsed ? "md:hidden" : ""}`}>
        <SectionTitle title="Notifications" expanded={showNotifications} onClick={() => setShowNotifications(!showNotifications)} />
        {showNotifications && (
          <div className="rounded-xl border border-[#547FA3] bg-[#294A70] p-3">
            <p className="text-sm font-medium text-white">Alerts</p>
            <p className="mt-2 text-xs leading-5 text-[#C5D5E5]">Live notification alerts will appear here when connected.</p>
          </div>
        )}
      </div>
      {collapsed && (
        <button type="button" aria-label="Show notifications" title="Notifications" onClick={() => { setShowNotifications(true); setCollapsed(false); }} className="mt-5 hidden rounded-lg border border-[#294A70] p-2 text-[#76C7FF] md:block">
          <span aria-hidden="true">♧</span>
        </button>
      )}
    </aside>
  );
}

// OPOSSUM module shortcuts v1
