"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
} from "react";

import {
  ComponentClientError,
  listComponents,
} from "@/lib/engineering/componentClient";

import type {
  ComponentListResponse,
} from "@/lib/engineering/componentClientTypes";

type Props = {
  workspaceId: string;
  projectId: string;
  projectName: string;
};

type LifecycleFilter = "active" | "archived" | "all";

type ComponentRow = ComponentListResponse["items"][number];

const button =
  "inline-flex items-center rounded-lg border border-[#426584] " +
  "px-3 py-2 text-sm font-semibold text-[#A5D8FF] " +
  "hover:bg-[#234564] disabled:cursor-not-allowed disabled:opacity-50";

const field =
  "w-full min-w-0 rounded-lg border border-[#426584] " +
  "bg-[#08182B] px-3 py-2 text-sm text-[#E8F2FF] " +
  "disabled:opacity-60";

const panel =
  "min-w-0 rounded-xl border border-[#34516D] bg-[#102942] p-4";

const kindLabels: Record<string, string> = {
  part: "Part",
  assembly: "Assembly",
  detail: "Detail",
  other: "Other",
};

function mergeRows(
  previous: ComponentRow[],
  incoming: ComponentRow[],
): ComponentRow[] {
  const rows = new Map<string, ComponentRow>();

  for (const row of previous) {
    rows.set(row.componentId, row);
  }

  for (const row of incoming) {
    rows.set(row.componentId, row);
  }

  return [...rows.values()];
}

/**
 * Remount the register whenever its authorization scope changes.
 * No protected component records are carried into another project.
 */
export default function ComponentRegister(props: Props) {
  return (
    <ScopedComponentRegister
      key={props.workspaceId + ":" + props.projectId}
      {...props}
    />
  );
}

function ScopedComponentRegister({
  workspaceId,
  projectId,
  projectName,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const searchId = useId();
  const filterId = useId();

  const requestRef = useRef<AbortController | null>(null);
  const requestSequence = useRef(0);

  const [register, setRegister] =
    useState<ComponentListResponse | null>(null);

  const [filter, setFilter] =
    useState<LifecycleFilter>("active");

  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    return () => {
      requestSequence.current += 1;
      requestRef.current?.abort();
      requestRef.current = null;
    };
  }, []);

  function cancelRequest() {
    requestSequence.current += 1;
    requestRef.current?.abort();
    requestRef.current = null;
  }

  function clearRegister() {
    cancelRequest();
    setRegister(null);
    setSearch("");
    setError("");
    setUnavailable(false);
    setBusy(false);
  }

  function closeRegister() {
    clearRegister();
    dialog.current?.close();
  }

  async function load(
    state: LifecycleFilter,
    afterNumber?: string,
  ) {
    cancelRequest();

    const sequence = requestSequence.current;
    const controller = new AbortController();

    requestRef.current = controller;

    setBusy(true);
    setError("");
    setUnavailable(false);

    if (!afterNumber) {
      setRegister(null);
    }

    try {
      const page = await listComponents(
        {
          workspaceId,
          projectId,
          state,
          ...(afterNumber ? { afterNumber } : {}),
        },
        controller.signal,
      );

      if (
        controller.signal.aborted ||
        sequence !== requestSequence.current
      ) {
        return;
      }

      if (
        afterNumber &&
        page.nextAfterNumber === afterNumber
      ) {
        throw new ComponentClientError(
          "Component pagination did not advance. Refresh the register.",
          502,
        );
      }

      setRegister(previous => {
        if (!afterNumber || !previous) {
          return page;
        }

        return {
          ...page,
          items: mergeRows(previous.items, page.items),
        };
      });
    } catch (failure) {
      if (
        controller.signal.aborted ||
        sequence !== requestSequence.current
      ) {
        return;
      }

      if (failure instanceof ComponentClientError) {
        if ([401, 403, 404, 503].includes(failure.status)) {
          setRegister(null);
          setSearch("");
        }

        if (failure.status === 503) {
          setUnavailable(true);
          setError(
            "The Component Register is not enabled on this database yet.",
          );
        } else {
          setError(failure.message);
        }
      } else {
        setError("Unable to load engineering components.");
      }
    } finally {
      if (sequence === requestSequence.current) {
        requestRef.current = null;
        setBusy(false);
      }
    }
  }

  function openRegister() {
    clearRegister();
    setFilter("active");

    if (!dialog.current?.open) {
      dialog.current?.showModal();
    }

    void load("active");
  }

  function changeFilter(next: LifecycleFilter) {
    setFilter(next);
    void load(next);
  }

  function loadMore() {
    if (
      busy ||
      requestRef.current ||
      !register?.nextAfterNumber
    ) {
      return;
    }

    void load(filter, register.nextAfterNumber);
  }

  const items = register?.items ?? [];

  const parentNumbers = new Map(
    items.map(item => [
      item.componentId,
      item.componentNumber,
    ]),
  );

  const normalizedSearch = search.trim().toLowerCase();

  const rows = items.filter(item => {
    if (!normalizedSearch) {
      return true;
    }

    const parentNumber = item.parentComponentId
      ? parentNumbers.get(item.parentComponentId) ?? ""
      : "";

    return [
      item.componentNumber,
      item.title,
      kindLabels[item.componentKind] ?? item.componentKind,
      parentNumber,
    ].some(value =>
      value.toLowerCase().includes(normalizedSearch),
    );
  });

  return (
    <>
      <button
        type="button"
        className={button}
        onClick={openRegister}
      >
        Component register
      </button>

      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        onCancel={event => {
          event.preventDefault();
          closeRegister();
        }}
        className={
          "fixed inset-0 m-auto max-h-[92dvh] " +
          "w-[min(1100px,95vw)] overflow-auto rounded-2xl " +
          "border border-[#315474] bg-[#0C2036] " +
          "text-[#EAF4FF] backdrop:bg-black/70"
        }
      >
        <header
          className={
            "sticky top-0 z-10 flex flex-wrap items-center " +
            "justify-between gap-3 border-b border-[#315474] " +
            "bg-[#102941] p-4 sm:p-5"
          }
        >
          <div className="min-w-0">
            <h2 id={titleId} className="text-xl font-bold">
              Component register
            </h2>

            <p className="break-words text-sm text-[#B9D1E6]">
              {projectName}
            </p>
          </div>

          <button
            type="button"
            className={button}
            onClick={closeRegister}
          >
            Close register
          </button>
        </header>

        <div className="space-y-4 p-4 sm:p-5">
          <p className="text-sm text-[#B9D1E6]">
            Project engineering components, assembly relationships,
            technical revisions and lifecycle records. These records
            do not authorize production release.
          </p>

          {error && (
            <p
              role="alert"
              className={
                "rounded-lg border border-[#805561] " +
                "bg-[#3C2639] p-3 text-sm text-[#FFD0C8]"
              }
            >
              {error}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              className={button}
              disabled={busy}
              onClick={() => void load(filter)}
            >
              Refresh register
            </button>

            {register && (
              <p className="text-sm text-[#B9D1E6]">
                {register.canWrite
                  ? "Editing controls are not enabled in this interface yet."
                  : "Read-only: permissions or project state restrict editing."}
              </p>
            )}
          </div>

          <section
            aria-label="Current component register"
            aria-busy={busy}
            className={panel + " space-y-4"}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-semibold">
                Components

                {register && (
                  <span className="ml-2 text-sm font-normal text-[#A9C3D9]">
                    {items.length} loaded
                  </span>
                )}
              </h3>

              <span className="text-xs text-[#A9C3D9]">
                Technical register
              </span>
            </div>

            <div className="grid gap-3 sm:grid-cols-[1fr_200px]">
              <div className="min-w-0">
                <label
                  htmlFor={searchId}
                  className="mb-1 block text-sm text-[#B9D1E6]"
                >
                  Search loaded components
                </label>

                <input
                  id={searchId}
                  type="search"
                  className={field}
                  value={search}
                  disabled={!register}
                  placeholder="Component number, title or type"
                  onChange={event => setSearch(event.target.value)}
                />
              </div>

              <div>
                <label
                  htmlFor={filterId}
                  className="mb-1 block text-sm text-[#B9D1E6]"
                >
                  Lifecycle status
                </label>

                <select
                  id={filterId}
                  className={field}
                  value={filter}
                  onChange={event =>
                    changeFilter(
                      event.target.value as LifecycleFilter,
                    )
                  }
                >
                  <option value="active">Active</option>
                  <option value="archived">Archived</option>
                  <option value="all">All components</option>
                </select>
              </div>
            </div>

            {busy && (
              <p
                role="status"
                className="text-sm text-[#A5D8FF]"
              >
                {register
                  ? "Loading more components..."
                  : "Loading component register..."}
              </p>
            )}

            {!register && !busy && !error && (
              <p className="text-sm text-[#B9D1E6]">
                Refresh the register to retrieve components.
              </p>
            )}

            {unavailable && (
              <p className="text-sm text-[#FFDA95]">
                Component records are unavailable. The existing
                Drawing Register remains a separate feature.
              </p>
            )}

            {register && rows.length === 0 && (
              <p className="text-sm text-[#B9D1E6]">
                {items.length
                  ? "No loaded components match your search."
                  : "No components match the selected lifecycle status."}
              </p>
            )}

            {rows.length > 0 && (
              <div
                className="overflow-x-auto"
                tabIndex={0}
                aria-label="Scrollable component table"
                role="region"
              >
                <table
                  className={
                    "w-full min-w-[720px] border-collapse " +
                    "text-left text-sm"
                  }
                >
                  <thead className="text-xs text-[#A9C3D9]">
                    <tr>
                      {[
                        "Component",
                        "Title",
                        "Type",
                        "Parent",
                        "Revision",
                        "Status",
                      ].map(heading => (
                        <th
                          key={heading}
                          scope="col"
                          className="p-2"
                        >
                          {heading}
                        </th>
                      ))}
                    </tr>
                  </thead>

                  <tbody>
                    {rows.map(item => (
                      <tr
                        key={item.componentId}
                        className="border-t border-[#34516D]"
                      >
                        <td className="break-all p-2 font-semibold">
                          {item.componentNumber}
                        </td>

                        <td className="max-w-[250px] break-words p-2">
                          {item.title}
                        </td>

                        <td className="p-2">
                          {kindLabels[item.componentKind] ??
                            item.componentKind}
                        </td>

                        <td className="p-2">
                          {!item.parentComponentId ? (
                            <span className="text-[#A9C3D9]">
                              None
                            </span>
                          ) : (
                            parentNumbers.get(
                              item.parentComponentId,
                            ) ?? (
                              <span
                                className="text-xs text-[#A9C3D9]"
                                title="Parent is outside the loaded results"
                              >
                                Not loaded
                              </span>
                            )
                          )}
                        </td>

                        <td className="p-2">
                          {item.revisionNo}
                        </td>

                        <td
                          className={
                            "p-2 " +
                            (item.archived
                              ? "text-[#FFDA95]"
                              : "text-[#A9DFC9]")
                          }
                        >
                          {item.archived ? "Archived" : "Active"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {register && (
              <div
                className={
                  "flex flex-wrap items-center justify-between " +
                  "gap-3 border-t border-[#34516D] pt-3"
                }
              >
                <p className="text-xs text-[#A9C3D9]">
                  Showing {rows.length} of {items.length} loaded
                  components.
                  {register.nextAfterNumber
                    ? " More records are available."
                    : " End of selected results."}
                </p>

                {register.nextAfterNumber && (
                  <button
                    type="button"
                    className={button}
                    disabled={busy}
                    onClick={loadMore}
                  >
                    Load more components
                  </button>
                )}
              </div>
            )}
          </section>
        </div>
      </dialog>
    </>
  );
}
