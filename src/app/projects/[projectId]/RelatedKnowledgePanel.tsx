"use client";

import { useEffect, useState } from "react";

type RelatedKnowledgeRecord = {
  id: string;
  title: string;
  category: string;
  description: string;
  tags: string[];
  updatedAt: string;
};

type PanelState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; records: RelatedKnowledgeRecord[] };

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isObject(
  value: unknown
): value is Record<string, unknown> {

  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value)
  );
}

function parseRelatedKnowledge(
  input: unknown,
  workspaceId: string,
  projectId: string
): RelatedKnowledgeRecord[] {

  if (
    !isObject(input) ||
    input.workspaceId !== workspaceId ||
    !Array.isArray(input.records) ||
    input.count !== input.records.length
  ) {
    throw new Error(
      "Invalid Knowledge workspace or collection response."
    );
  }

  const seen = new Set<string>();

  const related: RelatedKnowledgeRecord[] = [];

  for (const record of input.records) {

    if (
      !isObject(record) ||
      typeof record.id !== "string" ||
      !uuidPattern.test(record.id) ||
      typeof record.title !== "string" ||
      typeof record.category !== "string" ||
      typeof record.description !== "string" ||
      typeof record.editToken !== "string" ||
      !/^[0-9a-f]{64}$/.test(record.editToken) ||
      typeof record.created_at !== "string" ||
      typeof record.updated_at !== "string" ||
      !Number.isFinite(Date.parse(record.created_at)) ||
      !Number.isFinite(Date.parse(record.updated_at)) ||
      record.lifecycle_status !== "active" ||
      !Array.isArray(record.tags) ||
      !record.tags.every(
        (tag: unknown) => typeof tag === "string"
      ) ||
      !Array.isArray(record.projectIds) ||
      !record.projectIds.every(
        (id: unknown) =>
          typeof id === "string" &&
          uuidPattern.test(id)
      )
    ) {
      throw new Error(
        "Incomplete or invalid Knowledge record."
      );
    }

    const id = record.id.toLowerCase();

    if (seen.has(id)) {
      throw new Error(
        "Duplicate Knowledge record identity."
      );
    }

    seen.add(id);

    const projectIds =
      (record.projectIds as string[]).map(
        value => value.toLowerCase()
      );

    if (
      new Set(projectIds).size !== projectIds.length
    ) {
      throw new Error(
        "Duplicate Knowledge relationship identity."
      );
    }

    if (!projectIds.includes(projectId.toLowerCase())) {
      continue;
    }

    related.push({
      id,
      title: record.title,
      category: record.category,
      description: record.description,
      tags: record.tags as string[],
      updatedAt: record.updated_at,
    });
  }

  return related.sort(
    (left, right) =>
      Date.parse(right.updatedAt) -
      Date.parse(left.updatedAt) ||
      left.id.localeCompare(right.id)
  );
}

export default function RelatedKnowledgePanel({
  workspaceId,
  projectId,
}: {
  workspaceId: string;
  projectId: string;
}) {

  const [state, setState] = useState<PanelState>({
    status: "loading",
  });

  const [reloadVersion, setReloadVersion] = useState(0);

  useEffect(() => {

    const controller = new AbortController();

    async function loadRelatedKnowledge() {

      try {

        if (
          !uuidPattern.test(workspaceId) ||
          !uuidPattern.test(projectId)
        ) {
          throw new Error(
            "Invalid Project workspace context."
          );
        }

        const response = await fetch(
          `/api/knowledge?workspaceId=${encodeURIComponent(workspaceId)}`,
          {
            credentials: "same-origin",
            cache: "no-store",
            signal: controller.signal,
          }
        );

        if (!response.ok) {
          throw new Error(
            `Unable to retrieve related Knowledge (HTTP ${response.status}).`
          );
        }

        const payload: unknown = await response.json();

        const records = parseRelatedKnowledge(
          payload,
          workspaceId,
          projectId
        );

        if (!controller.signal.aborted) {

          setState({
            status: "ready",
            records,
          });
        }

      } catch (error) {

        if (!controller.signal.aborted) {

          setState({
            status: "error",
            message:
              error instanceof Error
                ? error.message
                : "Unable to retrieve related Knowledge.",
          });
        }
      }
    }

    void loadRelatedKnowledge();

    return () => controller.abort();

  }, [workspaceId, projectId, reloadVersion]);

  function refresh() {

    if (state.status === "loading") return;

    setState({ status: "loading" });

    setReloadVersion(
      current => current + 1
    );
  }

  return (
    <section
      aria-labelledby="related-knowledge-heading"
      aria-busy={state.status === "loading"}
      className="mt-6 space-y-5"
    >
      <header className="flex flex-wrap items-start justify-between gap-4">

        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-[#B49AFF]">
            OPOSSUM CORE / CONNECTED RECORDS
          </p>

          <h2
            id="related-knowledge-heading"
            className="mt-2 text-xl font-semibold text-[#EAF2FC]"
          >
            Related Knowledge
          </h2>

          <p className="mt-2 text-sm leading-6 text-[#A9BCD2]">
            Procedures, standards, research, and reference
            information connected to this Project through
            the CORE relationship layer.
          </p>
        </div>

        <button
          type="button"
          onClick={refresh}
          disabled={state.status === "loading"}
          className="rounded-lg border border-[#8064B0] bg-[#29233F] px-4 py-2 text-sm font-semibold text-[#D8C8FF] transition hover:bg-[#392C55] disabled:opacity-50"
        >
          Refresh Knowledge
        </button>

      </header>

      {state.status === "loading" ? (

        <div
          role="status"
          className="rounded-xl border border-[#625184] bg-[#20263D] p-6 text-sm text-[#D8C8FF]"
        >
          Loading related Knowledge...
        </div>

      ) : state.status === "error" ? (

        <div
          role="alert"
          className="rounded-xl border border-amber-500/40 bg-amber-950/20 p-5"
        >
          <h3 className="font-semibold text-amber-200">
            Related Knowledge unavailable
          </h3>

          <p className="mt-2 text-sm text-[#DCEBFA]">
            {state.message}
          </p>

          <button
            type="button"
            onClick={refresh}
            className="mt-4 rounded-lg border border-amber-500/40 px-4 py-2 text-sm font-semibold text-amber-200 hover:bg-amber-950/50"
          >
            Try again
          </button>
        </div>

      ) : (

        <>
          <div className="flex flex-wrap items-center justify-between gap-3">

            <p
              role="status"
              className="text-sm font-medium text-[#D8C8FF]"
            >
              {state.records.length} related{" "}
              {state.records.length === 1
                ? "record"
                : "records"}
            </p>

            <span className="rounded-full border border-[#625184] bg-[#29233F] px-3 py-1 text-xs font-semibold text-[#B49AFF]">
              Active records
            </span>

          </div>

          {state.records.length === 0 ? (

            <div className="rounded-xl border border-dashed border-[#625184] bg-[#17283F] p-8">

              <h3 className="font-semibold text-[#EAF2FC]">
                No related Knowledge records
              </h3>

              <p className="mt-2 text-sm leading-6 text-[#A9BCD2]">
                Active Knowledge records associated with
                this Project will appear here.
              </p>

            </div>

          ) : (

            <div className="grid gap-4 lg:grid-cols-2">

              {state.records.map(record => (

                <article
                  key={record.id}
                  data-knowledge-id={record.id}
                  className="min-w-0 rounded-xl border border-[#625184] border-l-4 border-l-[#B49AFF] bg-[#192D46] p-5 transition hover:border-[#B49AFF]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">

                    <span className="rounded-full border border-[#8064B0] bg-[#29233F] px-3 py-1 text-xs font-semibold text-[#D8C8FF]">
                      {record.category}
                    </span>

                    <span className="text-xs text-[#A9BCD2]">
                      Updated{" "}
                      {new Date(
                        record.updatedAt
                      ).toLocaleDateString("en-US", {
                        month: "short",
                        day: "numeric",
                        year: "numeric",
                        timeZone: "UTC",
                      })}
                    </span>

                  </div>

                  <h3 className="mt-4 break-words text-lg font-semibold text-[#EAF2FC]">
                    <a
                      href={`/knowledge#knowledge-record-${record.id}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      title="Open Knowledge record in a new tab"
                      className="rounded-sm underline underline-offset-4 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2"
                    >
                      {record.title}
                    </a>
                  </h3>

                  <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-6 text-[#B6C7DA]">
                    {record.description ||
                      "No description provided."}
                  </p>

                  {record.tags.length > 0 && (

                    <div
                      aria-label="Knowledge tags"
                      className="mt-4 flex flex-wrap gap-2"
                    >
                      {record.tags.map((tag, index) => (
                        <span
                          key={`${index}:${tag}`}
                          className="max-w-full break-words rounded-full border border-[#625184] bg-[#29233F] px-3 py-1 text-xs text-[#D8C8FF]"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>

                  )}

                </article>

              ))}

            </div>

          )}

          <p className="text-xs leading-5 text-[#A9BCD2]">
            Relationships are maintained through the Knowledge
            module. This panel does not modify Knowledge records
            or Project relationships.
          </p>
        </>
      )}

    </section>
  );
}
