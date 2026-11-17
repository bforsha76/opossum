"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import OpossumBrand from "@/components/OpossumBrand";

type Module = {
  name: string;
  href: string;
  code: string;
  color: string;
};

const modules: Module[] = [
  {
    name: "Projects",
    href: "/projects",
    code: "01",
    color: "var(--module-projects)",
  },
  {
    name: "Knowledge",
    href: "/knowledge",
    code: "02",
    color: "var(--module-knowledge)",
  },
  {
    name: "Estimate",
    href: "/estimate",
    code: "03",
    color: "var(--module-estimates)",
  },
  {
    name: "Inventory",
    href: "/inventory",
    code: "04",
    color: "var(--module-inventory)",
  },
  {
    name: "Maker",
    href: "/maker",
    code: "05",
    color: "var(--module-maker)",
  },
  {
    name: "Market",
    href: "/market",
    code: "06",
    color: "var(--opossum-secondary)",
  },
];

const workspace = [
  { name: "CORE Overview", href: "/", icon: "◉" },
  { name: "My Tasks", href: "/projects", icon: "☑" },
  { name: "AI Command", href: "/#assistant", icon: "✦" },
  { name: "Activity", href: "/activity", icon: "◷" },
];

const quickActions = [
{
  name: "New Project",
  href: "/projects?action=new-project",
  icon: "+",
},
{
  name: "New Task",
  href: "/projects?action=new-task",
  icon: "+",
},  {
    name: "Knowledge Record",
    href: "/knowledge",
    icon: "+",
  },
];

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

  const [favorites, setFavorites] = useState<string[]>([]);
  const [recent, setRecent] = useState<string[]>([]);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [expanded, setExpanded] = useState({
    workspace: true,
    quickActions: true,
    favorites: true,
    recent: true,
    notifications: true,
    system: true,
  });

  useEffect(() => {
    try {
      const savedFavorites = JSON.parse(
        localStorage.getItem("opossum-sidebar-favorites") || "[]"
      );

      const savedRecent = JSON.parse(
        localStorage.getItem("opossum-sidebar-recent") || "[]"
      );

      if (Array.isArray(savedFavorites)) {
        setFavorites(savedFavorites);
      }

      if (Array.isArray(savedRecent)) {
        setRecent(savedRecent);
      }
    } catch {
      setFavorites([]);
      setRecent([]);
    }
  }, []);

  useEffect(() => {
    const currentModule = modules.find(
      (item) => pathname === item.href ||
        pathname.startsWith(`${item.href}/`)
    );

    if (!currentModule) return;

    setRecent((previous) => {
      const updated = [
        currentModule.href,
        ...previous.filter((href) => href !== currentModule.href),
      ].slice(0, 5);

      localStorage.setItem(
        "opossum-sidebar-recent",
        JSON.stringify(updated)
      );

      return updated;
    });
  }, [pathname]);

  function toggleSection(
    section: keyof typeof expanded
  ) {
    setExpanded((current) => ({
      ...current,
      [section]: !current[section],
    }));
  }

  function toggleFavorite(href: string) {
    setFavorites((current) => {
      const updated = current.includes(href)
        ? current.filter((item) => item !== href)
        : [...current, href];

      localStorage.setItem(
        "opossum-sidebar-favorites",
        JSON.stringify(updated)
      );

      return updated;
    });
  }

  function isActive(href: string) {
    if (href === "/") return pathname === "/";

    return (
      pathname === href ||
      pathname.startsWith(`${href}/`)
    );
  }

  function renderModule(module: Module) {
    const active = isActive(module.href);
    const favorite = favorites.includes(module.href);

    return (
      <div
        key={module.href}
        className="flex items-center gap-1"
      >
        <Link
          href={module.href}
          aria-current={active ? "page" : undefined}
          style={{
            borderLeft: `3px solid ${
              active ? module.color : "transparent"
            }`,
            backgroundColor: active
              ? "rgba(255,255,255,0.12)"
              : "transparent",
          }}
          className="flex min-w-0 flex-1 items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-[#DCE6F0] transition hover:bg-[#547FA3]"
        >
          <span
            className="w-6 shrink-0 text-[10px] font-semibold"
            style={{ color: module.color }}
          >
            {module.code}
          </span>

          <span className="truncate">{module.name}</span>
        </Link>

        <button
          type="button"
          onClick={() => toggleFavorite(module.href)}
          aria-label={
            favorite
              ? `Remove ${module.name} from favorites`
              : `Add ${module.name} to favorites`
          }
          title={
            favorite
              ? "Remove favorite"
              : "Add favorite"
          }
          className="rounded-lg px-2 py-2 text-sm transition hover:bg-[#547FA3]"
          style={{
            color: favorite ? "#D4AD68" : "#8FA7BF",
          }}
        >
          {favorite ? "★" : "☆"}
        </button>
      </div>
    );
  }

  const favoriteModules = modules.filter((module) =>
    favorites.includes(module.href)
  );

  const recentModules = recent
    .map((href) =>
      modules.find((module) => module.href === href)
    )
    .filter((module): module is Module => Boolean(module));

  const currentModule = modules.find(
    (module) => isActive(module.href)
  );

  return (
<aside
  className={`
    flex w-full shrink-0 flex-col
    border-b border-[#294A70]
    bg-[#08182B] p-5
    text-[#DCE6F0]
    transition-all duration-300
    md:sticky md:top-0 md:h-screen
    md:overflow-y-auto
    md:border-b-0 md:border-r
    ${sidebarCollapsed ? "md:w-20" : "md:w-64"}
  `}
>
{/* SIDEBAR TOGGLE */}
<div className="mb-5 flex justify-end">
  <button
    type="button"
    onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
    aria-label={
      sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"
    }
    aria-expanded={!sidebarCollapsed}
    className="
      flex h-9 w-9 items-center justify-center
      rounded-lg border border-[#294A70]
      bg-[#142B45] text-[#76C7FF]
      transition hover:bg-[#294A70]
    "
  >
    ☰
  </button>
</div>
<div className={sidebarCollapsed ? "md:hidden" : ""}>
     {/* BRAND */}
      <Link href="/" className="mb-7 block">
        <OpossumBrand subtitle="" />
      </Link>

      {/* WORKSPACE */}
      <SectionTitle
        title="Workspace"
        expanded={expanded.workspace}
        onClick={() => toggleSection("workspace")}
      />

      {expanded.workspace && (
        <nav className="mb-5 space-y-1">
          {workspace.map((item) => {
            const active =
              item.href === "/"
                ? pathname === "/"
                : item.href === "/#assistant"
                  ? false
                  : isActive(item.href);

            return (
              <Link
                key={item.name}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-all duration-200 hover:bg-[#173B5C] ${
                  active ? "bg-[#294A70] font-semibold" : ""
                }`}
              >
                <span className="w-6 text-center text-[#9FB5CB]">
                  {item.icon}
                </span>
                {item.name}
              </Link>
            );
          })}
        </nav>
      )}

      {/* QUICK ACTIONS */}
      <SectionTitle
        title="Quick Actions"
        expanded={expanded.quickActions}
        onClick={() => toggleSection("quickActions")}
      />

      {expanded.quickActions && (
        <div className="mb-5 space-y-1">
          {quickActions.map((action) => (
            <Link
              key={action.name}
              href={action.href}
              className="flex items-center gap-3 rounded-xl px-3 py-2 text-sm transition hover:bg-[#547FA3]"
            >
              <span className="flex h-6 w-6 items-center justify-center rounded-md bg-[#294A70] text-[#65B7C3]">
                {action.icon}
              </span>
              {action.name}
            </Link>
          ))}
        </div>
      )}

      {/* FAVORITES */}
      <SectionTitle
        title="Favorites"
        expanded={expanded.favorites}
        onClick={() => toggleSection("favorites")}
      />

      {expanded.favorites && (
        <div className="mb-5 space-y-1">
          {favoriteModules.length > 0 ? (
            favoriteModules.map(renderModule)
          ) : (
            <p className="px-3 py-2 text-xs leading-5 text-[#9FB5CB]">
              Star a module to add it here.
            </p>
          )}
        </div>
      )}

      {/* RECENTLY USED */}
      <SectionTitle
        title="Recently Used"
        expanded={expanded.recent}
        onClick={() => toggleSection("recent")}
      />

      {expanded.recent && (
        <div className="mb-5 space-y-1">
          {recentModules.length > 0 ? (
            recentModules.map(renderModule)
          ) : (
            <p className="px-3 py-2 text-xs leading-5 text-[#9FB5CB]">
              Recently visited modules appear here.
            </p>
          )}
        </div>
      )}

      {/* CURRENT MODULE */}
      {currentModule && (
        <div className="mb-5 rounded-xl border border-[#547FA3] bg-[#294A70] p-3">
          <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[#9FB5CB]">
            Current Module
          </p>

          <p className="mt-2 text-sm font-semibold text-white">
            {currentModule.name}
          </p>

          <p className="mt-1 text-xs leading-5 text-[#C5D5E5]">
            You are working in the {currentModule.name} workspace.
          </p>
        </div>
      )}

      {/* NOTIFICATIONS */}
      <SectionTitle
        title="Notifications"
        expanded={expanded.notifications}
        onClick={() => toggleSection("notifications")}
      />

      {expanded.notifications && (
        <div className="mb-5 rounded-xl border border-[#547FA3] bg-[#294A70] p-3">
          <div className="flex items-center gap-2">
            <span className="text-lg">♧</span>
            <span className="text-sm font-medium text-white">
              Alerts
            </span>
          </div>

          <p className="mt-2 text-xs leading-5 text-[#C5D5E5]">
            Live notification alerts will appear here
            when connected.
          </p>
        </div>
      )}

      {/* SYSTEM */}
      <SectionTitle
        title="System"
        expanded={expanded.system}
        onClick={() => toggleSection("system")}
      />

      {expanded.system && (
        <div className="mb-6 space-y-1">
          <div
            className="rounded-xl px-3 py-2 text-sm text-[#9FB5CB]"
            title="Settings are planned"
          >
            ⚙ Settings — Coming soon
          </div>

          <div
            className="rounded-xl px-3 py-2 text-sm text-[#9FB5CB]"
            title="Help center is planned"
          >
            ? Help — Coming soon
          </div>
        </div>
      )}

  {/* FOOTER */}
<div className="mt-auto border-t border-[#284663] pt-5">
  <div
    className="
      flex items-center justify-center gap-2
      rounded-xl border border-[#28577A]
      bg-[#102B46] px-3 py-3
      shadow-[inset_0_0_16px_rgba(56,189,248,0.06)]
    "
  >
    <span
      className="
        h-2 w-2 rounded-full
        bg-[#38BDF8]
        shadow-[0_0_10px_rgba(56,189,248,0.65)]
      "
    />

    <span className="text-[11px] font-semibold tracking-[0.15em] text-[#B9DDF2]">
      OPOSSUM CORE
    </span>

    <span className="rounded-md bg-[#1A4567] px-2 py-1 text-[10px] font-bold text-[#70D6FF]">
      V0.1
    </span>
  </div>
</div>
      </div>
    {/* COLLAPSED NAVIGATION */}
{sidebarCollapsed && (
  <nav
    aria-label="Compact navigation"
    className="hidden flex-col items-center gap-3 md:flex"
  >
    <Link
      href="/"
      title="Overview"
      aria-label="Overview"
      className="flex h-10 w-10 items-center justify-center rounded-xl text-xl text-[#76C7FF] transition hover:bg-[#294A70]"
    >
      ◉
    </Link>

    <Link
      href="/projects"
      title="Projects"
      aria-label="Projects"
      className="flex h-10 w-10 items-center justify-center rounded-xl text-xl text-[#76C7FF] transition hover:bg-[#294A70]"
    >
      ◈
    </Link>

    <Link
      href="/#assistant"
      title="AI Command"
      aria-label="AI Command"
      className="flex h-10 w-10 items-center justify-center rounded-xl text-xl text-[#76C7FF] transition hover:bg-[#294A70]"
    >
      ✦
    </Link>

    <Link
      href="/activity"
      title="Activity"
      aria-label="Activity"
      className="flex h-10 w-10 items-center justify-center rounded-xl text-xl text-[#76C7FF] transition hover:bg-[#294A70]"
    >
      ◷
    </Link>

    <div className="my-2 h-px w-8 bg-[#294A70]" />

    <Link
      href="/projects?action=new-project"
      title="New Project"
      aria-label="New Project"
      className="flex h-10 w-10 items-center justify-center rounded-xl text-xl text-[#76C7FF] transition hover:bg-[#294A70]"
    >
      +
    </Link>
  </nav>
)}
    </aside>
  );
}