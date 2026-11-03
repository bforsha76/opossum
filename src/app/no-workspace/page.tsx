import Link from "next/link";

export default function NoWorkspacePage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-[#f5f4ef] px-6 text-[#242820]">
      <div className="w-full max-w-lg rounded-3xl border border-[#deded3] bg-white p-10 text-center shadow-sm">
        <div className="mb-6 text-5xl">🦡</div>

        <p className="text-xs font-semibold uppercase tracking-[0.3em] text-[#777c6c]">
          Opossum CORE
        </p>

        <h1 className="mt-4 text-3xl font-semibold">
          Your Workspace Awaits
        </h1>

        <p className="mt-5 text-sm leading-7 text-[#666c5d]">
          Your account is active, but you haven&apos;t been assigned
          to a business workspace yet.
        </p>

        <p className="mt-4 text-sm leading-7 text-[#666c5d]">
          Once a workspace administrator invites you and your
          membership is activated, you&apos;ll be able to access
          your authorized workspace.
        </p>

        <div className="mt-8 rounded-2xl bg-[#f0f2eb] p-5 text-left">
          <p className="text-sm font-semibold text-[#536448]">
            What happens next?
          </p>

          <p className="mt-2 text-sm leading-6 text-[#666c5d]">
            Contact your workspace administrator to request
            an invitation. Workspace creation and invitation
            management are coming soon.
          </p>
        </div>

        <Link
          href="/login"
          className="mt-8 inline-flex rounded-xl bg-[#536448] px-6 py-3 text-sm font-semibold text-white transition hover:bg-[#435238]"
        >
          Return to Login
        </Link>

        <p className="mt-8 text-xs text-[#85897c]">
          OPOSSUM CORE · Modular by design · Built to grow
        </p>
      </div>
    </main>
  );
}