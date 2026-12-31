"use client";

import ModuleIcon from "@/components/ui/ModuleIcon";

import type {
  ReactNode,
  ButtonHTMLAttributes,
  InputHTMLAttributes,
} from "react";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { moduleShortcut, supplyChainSectionForPath, navigationModuleForPath } from "@/lib/config/modules";

import type {
  ModuleDefinition,
} from "@/lib/config/modules";


// ============================================================
// STATUS BADGE
// ============================================================

type StatusTone =
  | "neutral"
  | "success"
  | "warning"
  | "danger"
  | "info"
  | "accent";

const statusStyles: Record<StatusTone, string> = {
  neutral:
    "border-slate-600 bg-slate-800 text-slate-300",
  success:
    "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
  warning:
    "border-amber-500/30 bg-amber-500/10 text-amber-300",
  danger:
    "border-red-500/30 bg-red-500/10 text-red-300",
  info:
    "border-sky-500/30 bg-sky-500/10 text-sky-300",
  accent:
    "border-orange-500/30 bg-orange-500/10 text-orange-300",
};

export function StatusBadge({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: StatusTone;
}) {

  return (
    <span
      className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold ${statusStyles[tone]}`}
    >
      <span
        aria-hidden="true"
        className="h-1.5 w-1.5 rounded-full bg-current"
      />

      {children}
    </span>
  );
}


// ============================================================
// MODULE PAGE
// ============================================================

export function ModulePage({
  children,
}: {
  children: ReactNode;
}) {

  return (
    <main className="min-h-screen min-w-0 bg-[#071525] text-[#E8F2FF]">

      <div className="mx-auto max-w-[1600px] space-y-6 px-5 py-7 sm:px-8 xl:px-10">

        {children}

      </div>

    </main>
  );
}


// ============================================================
// MODULE HEADER
// ============================================================

export function ModuleHeader({
  module,
  actions,
}: {
  module: ModuleDefinition;
  actions?: ReactNode;
}) {

  return (
    <header className="relative overflow-hidden rounded-2xl border border-[#284D70] bg-gradient-to-br from-[#132D4B] to-[#0B2036] p-6 sm:p-8">

      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-12 -top-20 h-64 w-64 rounded-full opacity-10 blur-3xl"
        style={{ backgroundColor: module.color }}
      />

      <div className="relative flex flex-wrap items-start justify-between gap-6">

        <div className="flex items-start gap-4">

          <div
            className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl border text-lg font-bold"
            style={{
              color: module.color,
              borderColor: `${module.color}55`,
              backgroundColor: `${module.color}15`,
            }}
          >
            <ModuleIcon moduleKey={module.key} size={32} />
          </div>

          <div>

            <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-[#8DAFCB]">
              {module.key === "inventory" || module.key === "suppliers" ? (
                <>OPSM / <Link href="/supply-chain" className="hover:underline">Supply Chain</Link></>
              ) : <>OPSM / MODULE {String(moduleShortcut(module)).padStart(2, "0")}</>}
            </p>

            <h1 className="mt-2 text-3xl font-semibold tracking-tight text-white">
              {module.name}
            </h1>

            <div
              className="mt-3 h-0.5 w-20 rounded-full"
              style={{ backgroundColor: module.color }}
            />

            <p className="mt-3 max-w-2xl text-sm leading-6 text-[#A7C4DC]">
              {module.description}
            </p>

          </div>

        </div>

        <div className="flex flex-wrap items-center gap-3">

          <StatusBadge
            tone={
              module.status === "Connected"
                ? "success"
                : "info"
            }
          >
            {module.status}
          </StatusBadge>

          {actions}

        </div>

      </div>

    </header>
  );
}


// ============================================================
// METRIC CARD
// ============================================================

export function MetricCard({
  label,
  value,
  detail,
  color = "#6BC6EA",
  href,
}: {
  label: string;
  value: ReactNode;
  detail?: ReactNode;
  color?: string;
  href?: string;
}) {

  const content = (
    <>
      <div className="flex items-center justify-between gap-3">

        <span className="text-sm font-medium text-[#A7C4DC]">
          {label}
        </span>

        <span
          aria-hidden="true"
          className="h-2.5 w-2.5 rounded-full"
          style={{
            backgroundColor: color,
            boxShadow: `0 0 12px ${color}80`,
          }}
        />

      </div>

      <p className="mt-4 text-3xl font-bold tracking-tight text-white">
        {value}
      </p>

      {detail && (
        <p className="mt-3 text-xs leading-5 text-[#91ACC5]">
          {detail}
        </p>
      )}
    </>
  );

  const className =
    "block min-w-0 rounded-xl border border-[#284663] bg-[#10263E] p-5";

  const style = {
    boxShadow: `inset 0 3px 0 ${color}80`,
  };

  if (href) {

    return (
      <Link
        href={href}
        className={`${className} transition hover:border-[#547FA3] hover:bg-[#15304D]`}
        style={style}
      >
        {content}
      </Link>
    );

  }

  return (
    <div className={className} style={style}>
      {content}
    </div>
  );
}


// ============================================================
// PANEL
// ============================================================

export function Panel({
  title,
  description,
  actions,
  children,
}: {
  title?: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {

  return (
    <section className="min-w-0 overflow-hidden rounded-xl border border-[#284663] bg-[#10263E]">

      {(title || description || actions) && (

        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[#284663] px-5 py-4">

          <div>

            {title && (
              <h2 className="text-lg font-semibold text-[#E8F2FF]">
                {title}
              </h2>
            )}

            {description && (
              <p className="mt-1 text-xs leading-5 text-[#91ACC5]">
                {description}
              </p>
            )}

          </div>

          {actions}

        </header>

      )}

      <div className="p-5">

        {children}

      </div>

    </section>
  );
}


// ============================================================
// ACTION BUTTON
// ============================================================

type ButtonVariant =
  | "primary"
  | "secondary"
  | "danger"
  | "archive"
  | "restore"
  | "ghost";

const buttonStyles: Record<ButtonVariant, string> = {
  primary:
    "border-current text-[#071525] hover:brightness-110 active:brightness-95",
  secondary:
    "border-[#416D91] bg-[#173B5B] text-[#E8F2FF] hover:bg-[#235075]",
  danger:
    "border-red-500/40 bg-red-950/40 text-red-300 hover:bg-red-900/40",
  archive:
    "border-amber-500/40 bg-amber-950/30 text-amber-200 hover:bg-amber-900/40",
  restore:
    "border-emerald-500/40 bg-emerald-950/30 text-emerald-200 hover:bg-emerald-900/40",
  ghost:
    "border-transparent bg-transparent text-[#A7C4DC] hover:bg-[#173B5B]",
};

export function useModuleAccent(): string {

  const pathname = usePathname() ?? "/";

  const activeModule = supplyChainSectionForPath(pathname) ?? navigationModuleForPath(pathname);

  return activeModule?.color ?? "#D88748";

}

export function ActionButton({
  variant = "secondary",
  className = "",
  children,
  type = "button",
  style,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
}) {

  const accent = useModuleAccent();

  const primaryStyle =
    variant === "primary"
      ? {
          backgroundColor: accent,
          borderColor: accent,
          color: "#071525",
        }
      : {};

  const focusColor =
    variant === "danger"
      ? "#F87171"
      : variant === "archive"
        ? "#FBBF24"
        : variant === "restore"
          ? "#34D399"
          : accent;

  return (
    <button
      type={type}
      style={{ ...style, ...primaryStyle, outlineColor: focusColor }}
      className={`inline-flex items-center justify-center gap-2 rounded-lg border px-4 py-2.5 text-sm font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:brightness-100 ${buttonStyles[variant]} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}


// ============================================================
// SEARCH INPUT
// ============================================================

export function SearchInput({
  className = "",
  style,
  ...props
}: InputHTMLAttributes<HTMLInputElement>) {

  const accent = useModuleAccent();

  return (
    <input
      type="search"
      aria-label="Search records"
      placeholder="Search records..."
      style={{ ...style, outlineColor: accent }}
      className={`w-full rounded-lg border border-[#315574] bg-[#08182B] px-4 py-2.5 text-sm text-[#E8F2FF] outline-none placeholder:text-[#7896B0] focus-visible:outline-2 focus-visible:outline-offset-1 transition disabled:cursor-not-allowed disabled:opacity-40 ${className}`}
      {...props}
    />
  );
}


// ============================================================
// EMPTY STATE
// ============================================================

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {

  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">

      <div
        aria-hidden="true"
        className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl border border-[#315574] bg-[#0B2036] text-xl text-[#6BC6EA]"
      >
        +
      </div>

      <h3 className="font-semibold text-[#E8F2FF]">
        {title}
      </h3>

      {description && (

        <p className="mt-2 max-w-md text-sm leading-6 text-[#91ACC5]">
          {description}
        </p>

      )}

      {action && (

        <div className="mt-5">
          {action}
        </div>

      )}

    </div>
  );
}


// ============================================================
// DATA TABLE
// ============================================================

export type TableColumn<T> = {
  key: string;
  label: string;
  render: (row: T) => ReactNode;
  align?: "left" | "right" | "center";
};

export function DataTable<T>({
  columns,
  rows,
  rowKey,
  emptyMessage = "No records found.",
}: {
  columns: TableColumn<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  emptyMessage?: string;
}) {

  const alignment = {
    left: "text-left",
    right: "text-right",
    center: "text-center",
  };

  return (
    <div className="overflow-x-auto rounded-lg border border-[#284663]">

      <table className="w-full border-collapse text-sm">

        <thead className="bg-[#0B2036]">

          <tr>

            {columns.map((column) => (

              <th
                key={column.key}
                scope="col"
                className={`whitespace-nowrap px-4 py-3 text-xs font-semibold uppercase tracking-wide text-[#91ACC5] ${alignment[column.align ?? "left"]}`}
              >
                {column.label}
              </th>

            ))}

          </tr>

        </thead>

        <tbody className="divide-y divide-[#284663]">

          {rows.length === 0 ? (

            <tr>

              <td
                colSpan={columns.length}
                className="px-4 py-10 text-center text-[#91ACC5]"
              >
                {emptyMessage}
              </td>

            </tr>

          ) : (

            rows.map((row) => (

              <tr
                key={rowKey(row)}
                className="transition hover:bg-[#17304B]"
              >

                {columns.map((column) => (

                  <td
                    key={column.key}
                    className={`px-4 py-3 text-[#DCE6F0] ${alignment[column.align ?? "left"]}`}
                  >
                    {column.render(row)}
                  </td>

                ))}

              </tr>

            ))

          )}

        </tbody>

      </table>

    </div>
  );
}


// ============================================================
// PROGRESS BAR
// ============================================================

export function ProgressBar({
  value,
  color = "#36A6A0",
  label = "Progress",
}: {
  value: number;
  color?: string;
  label?: string;
}) {

  const progress = Number.isFinite(value)
    ? Math.min(100, Math.max(0, value))
    : 0;

  return (
    <div className="space-y-2">

      <div className="flex items-center justify-between gap-3 text-xs">

        <span className="text-[#91ACC5]">
          {label}
        </span>

        <span className="font-semibold text-[#E8F2FF]">
          {Math.round(progress)}%
        </span>

      </div>

      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={progress}
        className="h-2 overflow-hidden rounded-full bg-[#08182B]"
      >

        <div
          className="h-full rounded-full transition-all duration-300"
          style={{
            width: `${progress}%`,
            backgroundColor: color,
          }}
        />

      </div>

    </div>
  );
}


// ============================================================
// DEMONSTRATION BANNER
// ============================================================

export function DemoBanner({
  description = "This workspace uses demonstration data. Changes are not written to the operational database.",
}: {
  description?: string;
}) {

  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-[#D88748]/30 bg-[#D88748]/10 px-5 py-4">

      <StatusBadge tone="accent">
        Demonstration
      </StatusBadge>

      <p className="text-xs leading-5 text-[#E5B58E]">
        {description}
      </p>

    </div>
  );
}