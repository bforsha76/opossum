import Link from "next/link";
import type { ReactNode } from "react";

export default function MakerLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <nav aria-label="Maker views" className="mx-auto flex max-w-[1600px] flex-wrap gap-3 px-5 pt-5 sm:px-10">
        <Link href="/maker" className="rounded-lg border border-[#87504D] px-3 py-2 text-sm font-semibold text-[#E47B72] hover:bg-[#382327]">Maker board</Link>
        <Link href="/maker/material-pulls" className="rounded-lg border border-[#87504D] px-3 py-2 text-sm font-semibold text-[#E47B72] hover:bg-[#382327]">Material pulls</Link>
      </nav>
      {children}
    </>
  );
}
