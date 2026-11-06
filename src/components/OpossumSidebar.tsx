"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import OpossumBrand from "@/components/OpossumBrand";

const navigation = [
  {
    name: "Overview",
    href: "/",
    code: "00",
  },
  {
    name: "Projects",
    href: "/projects",
    code: "01",
  },
  {
    name: "Knowledge",
    href: "/knowledge",
    code: "02",
  },
  {
    name: "Estimate",
    href: "/estimate",
    code: "03",
  },
  {
    name: "Inventory",
    href: "/inventory",
    code: "04",
  },
  {
  name: "Maker",
  href: "/maker",
  code: "05",
},

{
    name: "Market",
    href: "/market",
    code: "06",
  },
];

export default function OpossumSidebar() {
  const pathname = usePathname();

  return (
<aside className="flex w-full shrink-0 flex-col border-b border-[#deded3] bg-[#eeeee6] p-6 md:sticky md:top-0 md:h-screen md:overflow-y-auto md:w-64 md:border-b-0 md:border-r">      <Link href="/" className="mb-10 block">
        <OpossumBrand subtitle="Business operating system" />
      </Link>

      <p className="mb-3 text-[10px] font-semibold uppercase tracking-[0.22em] text-[#858779]">
        Workspaces
      </p>

      <nav className="flex flex-wrap gap-2 md:flex-col">
        {navigation.map((item) => {
          const isActive =
            item.href === "/"
              ? pathname === "/"
              : pathname.startsWith(item.href);

          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={isActive ? "page" : undefined}
              className={`flex items-center gap-3 rounded-xl px-3 py-3 text-sm transition ${
                isActive
                  ? "bg-[#dfe4d5] font-semibold text-[#354332]"
                  : "text-[#696d62] hover:bg-white/70 hover:text-[#292c27]"
              }`}
            >
              <span className="w-6 text-[10px] opacity-60">
                {item.code}
              </span>

              <span>{item.name}</span>

              {isActive && (
                <span className="ml-auto h-1.5 w-1.5 rounded-full bg-[#798568]" />
              )}
            </Link>
          );
        })}
      </nav>

      <div className="mt-8 rounded-xl border border-[#deded3] bg-white/60 p-4">
        <p className="text-xs font-semibold text-[#485443]">
          CORE workspace
        </p>

        <p className="mt-2 text-xs leading-5 text-[#777c70]">
          One connected foundation for your business, projects, knowledge,
          and operations.
        </p>
      </div>

      <div className="mt-8 text-[10px] uppercase tracking-[0.18em] text-[#999b90] md:mt-auto md:pt-10">
        OPOSSUM CORE · V0.1
      </div>
    </aside>
  );
}