
const modules = [
  {
    name: "Projects",
    code: "01",
    description: "Organize objectives, tasks, and project progress.",
    status: "Foundation",
  },
  {
    name: "Knowledge",
    code: "02",
    description: "Bring business documents and knowledge together.",
    status: "Planned",
  },
  {
    name: "Estimates",
    code: "03",
    description: "Develop material calculations and project estimates.",
    status: "Planned",
  },
  {
    name: "Inventory",
    code: "04",
    description: "Track materials, stock, and shop resources.",
    status: "Planned",
  },
  {
    name: "Maker",
    code: "05",
    description: "Connect designs, fabrication, and manufacturing.",
    status: "Planned",
  },
  {
    name: "Market",
    code: "06",
    description: "Support products, sales, and customer activity.",
    status: "Planned",
  },
];

export default function Home() {
  return (
    <main className="min-h-screen bg-[#f5f4ef] text-[#242820]">
      <aside className="fixed inset-y-0 left-0 hidden w-64 border-r border-[#deded3] bg-[#eeeee6] p-6 lg:flex lg:flex-col">
        <div className="mb-12">
          <div className="text-xs font-semibold uppercase tracking-[0.3em] text-[#777c6c]">
            Modular intelligence
          </div>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight">
            OPOSSUM<span className="text-[#7b8961]">.</span>
          </h1>
          <p className="mt-2 text-sm text-[#73776d]">CORE workspace · v0.1</p>
        </div>

        <div className="mb-3 text-xs font-semibold uppercase tracking-[0.2em] text-[#85897d]">
          Workspace
        </div>

        <nav className="space-y-2">
          <a
            href="#overview"
            className="block rounded-xl bg-[#dfe4d5] px-4 py-3 text-sm font-semibold"
          >
            ◈ &nbsp; Overview
          </a>
          <a
            href="#modules"
            className="block rounded-xl px-4 py-3 text-sm text-[#60665a] hover:bg-white/70"
          >
            ◫ &nbsp; Modules
          </a>
          <a
            href="#assistant"
            className="block rounded-xl px-4 py-3 text-sm text-[#60665a] hover:bg-white/70"
          >
            ◉ &nbsp; AI Command
          </a>
          <a
            href="#activity"
            className="block rounded-xl px-4 py-3 text-sm text-[#60665a] hover:bg-white/70"
          >
            ↗ &nbsp; Activity
          </a>
        </nav>

        <div className="mt-auto rounded-2xl border border-[#d8dacc] bg-[#f8f8f3] p-4">
          <div className="flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-[#81956b]" />
            <span className="text-xs font-semibold uppercase tracking-wider">
              Local development
            </span>
          </div>
          <p className="mt-3 text-xs leading-5 text-[#74796d]">
            Your workspace is running locally. AI integrations and business
            connections have not been enabled yet.
          </p>
        </div>
      </aside>

      <div className="lg:ml-64">
        <header className="flex items-center justify-between border-b border-[#deded3] bg-[#f9f8f4] px-6 py-5 sm:px-10">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#818577]">
              Opossum / Core
            </p>
            <h2 className="mt-1 text-lg font-semibold">Workspace overview</h2>
          </div>
          <div className="rounded-full border border-[#d8dacc] px-4 py-2 text-xs font-medium text-[#666c5d]">
            VERSION 0.1
          </div>
        </header>

        <div className="mx-auto max-w-7xl px-6 py-10 sm:px-10">
          <section id="overview" className="mb-12">
            <p className="mb-4 text-xs font-semibold uppercase tracking-[0.25em] text-[#7c8966]">
              One ecosystem. Many capabilities.
            </p>
            <h2 className="max-w-3xl text-4xl font-semibold leading-tight tracking-tight sm:text-6xl">
              Turn your objectives
              <br />
              into coordinated action.
            </h2>
            <p className="mt-6 max-w-2xl text-base leading-7 text-[#6b7065]">
              Opossum is a modular intelligence platform designed to help
              individuals and organizations coordinate knowledge, projects,
              tools, and business operations from one shared workspace.
            </p>
          </section>

          <section className="mb-12 grid gap-4 sm:grid-cols-3">
            <div className="rounded-2xl border border-[#deded3] bg-white/70 p-5">
              <p className="text-sm text-[#777c70]">Platform</p>
              <p className="mt-3 text-2xl font-semibold">CORE</p>
              <p className="mt-2 text-xs text-[#85897c]">
                Shared intelligence foundation
              </p>
            </div>
            <div className="rounded-2xl border border-[#deded3] bg-white/70 p-5">
              <p className="text-sm text-[#777c70]">Architecture</p>
              <p className="mt-3 text-2xl font-semibold">Modular</p>
              <p className="mt-2 text-xs text-[#85897c]">
                Expand capabilities independently
              </p>
            </div>
            <div className="rounded-2xl border border-[#deded3] bg-white/70 p-5">
              <p className="text-sm text-[#777c70]">Execution</p>
              <p className="mt-3 text-2xl font-semibold">Human-guided</p>
              <p className="mt-2 text-xs text-[#85897c]">
                Permissions, approvals, and oversight
              </p>
            </div>
          </section>

          <section id="modules" className="mb-14">
            <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#818577]">
                  Capability architecture
                </p>
                <h2 className="mt-2 text-2xl font-semibold">Module registry</h2>
              </div>
              <span className="text-sm text-[#85897c]">
                Initial concept · 6 modules
              </span>
            </div>

            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {modules.map((module) => (
                <article
                  key={module.code}
                  className="rounded-2xl border border-[#deded3] bg-white/70 p-5 transition hover:-translate-y-0.5 hover:border-[#aab39a]"
                >
                  <div className="mb-6 flex items-center justify-between">
                    <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#e8ebdf] text-sm font-semibold text-[#647251]">
                      {module.code}
                    </span>
                    <span className="rounded-full bg-[#f0f0e9] px-3 py-1 text-xs text-[#777c70]">
                      {module.status}
                    </span>
                  </div>
                  <h3 className="text-lg font-semibold">{module.name}</h3>
                  <p className="mt-2 min-h-12 text-sm leading-6 text-[#777c70]">
                    {module.description}
                  </p>
                </article>
              ))}
            </div>
          </section>

          <section id="assistant" className="mb-12">
            <div className="rounded-3xl bg-[#30392e] p-7 text-[#f5f4ef] sm:p-10">
              <p className="text-xs font-semibold uppercase tracking-[0.24em] text-[#b7c4a5]">
                Intelligence interface
              </p>
              <h2 className="mt-4 text-3xl font-semibold">AI Command Center</h2>
              <p className="mt-3 max-w-2xl text-sm leading-6 text-[#d0d4c9]">
                A unified place to define objectives, explore information, and
                coordinate work across Opossum&apos;s specialized capabilities.
              </p>

              <div className="mt-7 rounded-2xl border border-white/15 bg-white/5 p-4">
                <p className="mb-3 text-xs text-[#c4cbbb]">
                  Example objective
                </p>
                <p className="text-sm">
                  &ldquo;Prepare a product estimate using approved material
                  costs and the current project specifications.&rdquo;
                </p>
                <div className="mt-5 flex flex-wrap gap-2">
                  <span className="rounded-full border border-white/20 px-3 py-1.5 text-xs">
                    Projects
                  </span>
                  <span className="rounded-full border border-white/20 px-3 py-1.5 text-xs">
                    Knowledge
                  </span>
                  <span className="rounded-full border border-white/20 px-3 py-1.5 text-xs">
                    Estimates
                  </span>
                </div>
              </div>

              <p className="mt-5 text-xs leading-5 text-[#c4cbbb]">
                Concept preview only. The AI assistant, objective processing,
                and integrations are not connected yet.
              </p>
            </div>
          </section>

          <section id="activity" className="mb-8">
            <div className="rounded-2xl border border-[#deded3] bg-white/70 p-6">
              <h2 className="text-lg font-semibold">Activity & oversight</h2>
              <p className="mt-2 text-sm leading-6 text-[#777c70]">
                As capabilities are implemented, this area will provide
                visibility into workflow runs, approval requests, and recorded
                actions. No automated business actions are enabled in this
                prototype.
              </p>
            </div>
          </section>

          <footer className="border-t border-[#deded3] py-6 text-xs text-[#85897c]">
            OPOSSUM CORE · Modular by design · Built to grow
          </footer>
        </div>
      </div>
    </main>
  );
}
