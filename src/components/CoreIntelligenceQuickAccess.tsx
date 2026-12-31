import Link from "next/link";
import ModuleIcon from "@/components/ui/ModuleIcon";
import { INTELLIGENCE_MODULE } from "@/lib/config/modules";
import {
  INTELLIGENCE_SECTIONS,
  intelligenceSectionQuery,
  type ActiveIntelligenceSectionId,
  type IntelligenceSection,
} from "@/lib/config/intelligence";

type IntegratedSection = Extract<IntelligenceSection, { status: "Integrated" }>;

const integratedSections = INTELLIGENCE_SECTIONS.filter(
  (section): section is IntegratedSection => section.status === "Integrated",
);

// Concise navigation descriptions, not runtime or permission assertions.
const summaries: Record<ActiveIntelligenceSectionId, string> = {
  command: "Conversation preview",
  evidence: "Workspace context · gated evidence",
  briefs: "Project and task priorities",
  operations: "Live metrics · readiness",
};

export default function CoreIntelligenceQuickAccess() {
  return (
    <section
      id="assistant"
      aria-labelledby="core-intelligence-heading"
      className="relative min-w-0 overflow-hidden scroll-mt-8 rounded-2xl border border-[#505760] bg-gradient-to-br from-[#25292F] via-[#17191D] to-[#090A0C] p-4 text-[#F4F5F6] shadow-[0_8px_28px_rgba(0,0,0,0.32)] sm:p-5"
      style={{ borderLeft: "2px solid " + INTELLIGENCE_MODULE.color }}
    >
      <div aria-hidden="true" className="pointer-events-none absolute -left-20 -top-32 h-48 w-80 rounded-full bg-[#C1CBD6]/10 blur-3xl" />
      <div className="relative mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span aria-hidden="true" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#505760] bg-gradient-to-br from-[#353B43] to-[#15171B] text-[#C1CBD6]">
            <ModuleIcon moduleKey={INTELLIGENCE_MODULE.key} size={26} />
          </span>
          <div className="min-w-0">
            <h2 id="core-intelligence-heading" className="text-lg font-semibold tracking-tight">OPSM Intelligence</h2>
            <p className="text-xs leading-5 text-[#BCC4CE]">Quick access to your AI workspace</p>
          </div>
        </div>
        <kbd className="rounded-md border border-[#505760] bg-[#111317] px-2.5 py-1.5 text-xs font-medium text-[#C1CBD6]" title="Open Intelligence: press G, then I">G then I</kbd>
      </div>
      <nav aria-label="Intelligence quick access" className="relative grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2 2xl:grid-cols-4">
        {integratedSections.map(section => (
          <Link
            key={section.id}
            href={INTELLIGENCE_MODULE.href + intelligenceSectionQuery(section.id)}
            prefetch={false}
            className="group flex min-w-0 items-center justify-between gap-2 rounded-xl border border-[#3D434B] bg-gradient-to-br from-[#25292F] to-[#111317] px-3 py-3 transition hover:border-[#9BA7B4] hover:from-[#343A42] hover:to-[#1A1D21] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C1CBD6]"
          >
            <span className="min-w-0">
              <span className="block text-sm font-semibold leading-5 text-[#F4F5F6]">{section.label}</span>
              <span className="mt-1 block text-xs leading-4 text-[#BCC4CE]">{summaries[section.id]}</span>
            </span>
            <span aria-hidden="true" className="shrink-0 text-sm text-[#C1CBD6] transition-transform group-hover:translate-x-0.5 motion-reduce:transform-none">↗</span>
          </Link>
        ))}
      </nav>
    </section>
  );
}
