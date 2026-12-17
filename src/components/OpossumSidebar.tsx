"use client";

import Link from "next/link";
import ModuleShortcuts,{moduleKeys} from "./ModuleShortcuts";
import { usePathname } from "next/navigation";
import { useState } from "react";

import OpossumBrand from "@/components/OpossumBrand";
import ModuleIcon from "@/components/ui/ModuleIcon";
import { OPOSSUM_MODULES } from "@/lib/config/modules";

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

      <Link href="/" {...moduleKeys("/","Core Dashboard")} aria-label="OPOSSUM Core home" className="mb-6 block">
        <div className={collapsed ? "md:hidden" : ""}><OpossumBrand subtitle="" /></div>
        {collapsed && <span aria-hidden="true" className="hidden text-center font-semibold text-[#76C7FF] md:block">OP</span>}
      </Link>

      <nav aria-label="Business modules" className="space-y-1">
        <h2 className={`px-2 pb-1 text-[10px] font-semibold uppercase tracking-[0.2em] text-[#9FB5CB] ${collapsed ? "md:sr-only" : ""}`}>Business Modules</h2>
        {OPOSSUM_MODULES.map(module => {
          const active = pathname === module.href || pathname?.startsWith(`${module.href}/`);
          return (
            <Link
              key={module.href}
              href={module.href}
              {...moduleKeys(module.href,module.name)}
              aria-label={module.name}
              aria-current={active ? "page" : undefined}
              className={`flex min-w-0 items-center gap-3 rounded-xl py-2.5 text-sm transition hover:bg-[#294A70] ${collapsed ? "px-3 md:justify-center md:px-0" : "px-3"} ${active ? "bg-[#173B5C]" : ""}`}
              style={{ borderLeft: `3px solid ${active ? module.color : "transparent"}` }}
            >
              <span className="shrink-0" style={{ color: module.color }}><ModuleIcon moduleKey={module.key} size={23} /></span>
              <span className={`truncate ${collapsed ? "md:sr-only" : ""}`}>{module.name}</span>
            </Link>
          );
        })}
      </nav>
      <ModuleShortcuts collapsed={collapsed} path={pathname}/>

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
