"use client";

import { useMemo, useState } from "react";
import {
  INDUSTRY_FOUNDATION,
  searchIndustryFoundation,
} from "@/lib/ai/industryFoundation";

export default function IndustryFoundation() {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All topics");
  const categories = useMemo(
    () => ["All topics", ...new Set(INDUSTRY_FOUNDATION.map((entry) => entry.category))],
    []
  );
  const entries = useMemo(() => {
    return searchIndustryFoundation(query, {
      limit: 30,
      category: category === "All topics" ? undefined : category,
    });
  }, [category, query]);

  return (
    <section
      aria-labelledby="industry-foundation-heading"
      className="rounded-2xl border border-[#284663] bg-[#10263E] p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#B49AFF]">
            Built into OPSM
          </p>
          <h2 id="industry-foundation-heading" className="mt-1 text-lg font-semibold text-[#E8F2FF]">
            Millwork &amp; Woodworking Foundation
          </h2>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-[#A7C4DC]">
            Shared starting knowledge for residential and commercial millwork,
            custom woodworking, and furniture manufacturing. This foundation is
            searchable by the Orchestrator and available to every workspace.
          </p>
        </div>
        <span className="rounded-full border border-amber-400/40 bg-amber-400/10 px-3 py-1.5 text-xs font-medium text-amber-200">
          Initial content · domain review in progress
        </span>
      </div>

      <div className="mt-5 grid gap-3 sm:grid-cols-[minmax(0,1fr)_240px]">
        <label className="block">
          <span className="sr-only">Search industry foundation</span>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search materials, estimating, engineering, production…"
            className="w-full rounded-xl border border-[#416D91] bg-[#071525] px-4 py-3 text-sm text-white placeholder:text-[#7896B0] focus:border-[#B49AFF] focus:outline-none focus:ring-2 focus:ring-[#B49AFF]/30"
          />
        </label>
        <label className="block">
          <span className="sr-only">Filter by topic</span>
          <select
            value={category}
            onChange={(event) => setCategory(event.target.value)}
            className="w-full rounded-xl border border-[#416D91] bg-[#071525] px-4 py-3 text-sm text-white focus:border-[#B49AFF] focus:outline-none focus:ring-2 focus:ring-[#B49AFF]/30"
          >
            {categories.map((item) => <option key={item}>{item}</option>)}
          </select>
        </label>
      </div>

      <p className="mt-3 text-xs text-[#91ACC5]" aria-live="polite">
        Showing {entries.length} of {INDUSTRY_FOUNDATION.length} foundation topics.
      </p>

      <div className="mt-4 grid gap-3 lg:grid-cols-2">
        {entries.map((entry) => (
          <article key={entry.id} className="rounded-xl border border-[#284663] bg-[#0B2036] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[#B49AFF]">
                {entry.category}
              </span>
              <span className="text-[10px] text-[#7896B0]">
                Applies to {entry.appliesTo.join(" · ")}
              </span>
            </div>
            <h3 className="mt-2 text-sm font-semibold text-white">{entry.title}</h3>
            <p className="mt-2 text-sm leading-6 text-[#B8CDE0]">{entry.summary}</p>
            <ul className="mt-3 space-y-1.5 text-xs leading-5 text-[#91ACC5]">
              {entry.guidance.map((item) => <li key={item}>• {item}</li>)}
            </ul>
            {entry.sources.length > 0 && (
              <div className="mt-3 border-t border-[#284663] pt-3">
                <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#7896B0]">References</p>
                <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
                  {entry.sources.map((source) => (
                    <a
                      key={`${entry.id}-${source.url}`}
                      href={source.url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-xs text-sky-300 underline decoration-sky-300/40 underline-offset-2 hover:text-sky-100"
                    >
                      {source.publisher}: {source.title}
                    </a>
                  ))}
                </div>
              </div>
            )}
          </article>
        ))}
      </div>

      {entries.length === 0 && (
        <p className="mt-4 rounded-xl border border-[#284663] bg-[#0B2036] p-4 text-sm text-[#A7C4DC]">
          No foundation topics match that search. Try a broader term or clear the topic filter.
        </p>
      )}
    </section>
  );
}
