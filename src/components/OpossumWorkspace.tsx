import type { ReactNode } from "react";

type OpossumWorkspaceProps = {
  title: string;
  description: string;
  code: string;
  status?: "Active" | "In development" | "Planned";
  children: ReactNode;
};

export default function OpossumWorkspace({
  title,
  description,
  code,
  status = "In development",
  children,
}: OpossumWorkspaceProps) {
  return (
    <main className="min-w-0 px-6 py-8 md:px-10 md:py-10">
      <div className="mx-auto max-w-6xl">
        <header className="mb-8 border-b border-[#deded3] pb-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="mb-3 text-xs font-semibold uppercase tracking-[0.22em] text-[#858779]">
                OPOSSUM CORE / {code}
              </p>

              <h1 className="text-3xl font-semibold tracking-tight text-[#292c27]">
                {title}
              </h1>

              <p className="mt-3 max-w-2xl text-sm leading-6 text-[#696d62]">
                {description}
              </p>
            </div>

            <span className="rounded-full border border-[#deded3] bg-white/70 px-3 py-1.5 text-xs font-medium text-[#647251]">
              {status}
            </span>
          </div>
        </header>

        <section>{children}</section>
      </div>
    </main>
  );
}