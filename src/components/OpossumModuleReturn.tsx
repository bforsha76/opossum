"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { navigationModuleForPath, supplyChainSectionForPath } from "@/lib/config/modules";

type Stop = { root: string; name: string; href: string };
function stopFor(path: string, href: string): Stop | null {
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\")) return null;
  const m = supplyChainSectionForPath(path) ?? navigationModuleForPath(path);
  if (path === "/") return {root:"/",name:"Core",href};
  if (path === "/suppliers" || path.startsWith("/suppliers/")) return {root:"/suppliers",name:"Suppliers",href};
  if (path === "/projects" || path.startsWith("/projects/")) return {root:"/projects",name:"Projects",href};
  return m ? {root:m.href,name:m.name,href} : null;
}
export default function ModuleReturn() {
  const path = usePathname();
  const query = useSearchParams()?.toString() ?? "";
  const stack = useRef<Stop[]>([]);
  const [link,setLink] = useState<Stop|null>(null);
  useEffect(() => {
    const here = stopFor(path || "", location.pathname + location.search + location.hash);
    const trail = stack.current;
    function publish(next: Stop|null) {
      const frame = requestAnimationFrame(() => setLink(next));
      return () => cancelAnimationFrame(frame);
    }
    if (!here) { trail.length=0; return publish(null); }
    const index = trail.findIndex(s => s.root === here.root);
    if (index >= 0) trail.splice(index);
    if (!trail.length && here.root === "/suppliers" && new URLSearchParams(query).get("from")==="projects")
      trail.push({root:"/projects",name:"Projects",href:"/projects"});
    trail.push(here);
    return publish(here.root === "/" ? null : trail[trail.length-2] ?? null);
  }, [path,query]);
  if (!link) return null;
  return <nav aria-label="Return to previous module" className="fixed bottom-4 right-4 z-40 flex items-center rounded-xl border border-[#416D91] bg-[#10263E] text-sm font-semibold text-[#B9DFFF] shadow-xl">
    <Link className="px-4 py-3 hover:underline" href={link.href}>&larr; Return to {link.name}</Link>
    <button type="button" aria-label="Dismiss return shortcut" className="px-3 py-3" onClick={()=>setLink(null)}>&times;</button>
  </nav>;
}
