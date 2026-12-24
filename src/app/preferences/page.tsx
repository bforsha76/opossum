import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionCookie } from "@/lib/auth/sessionCookies";
import { validateSession } from "@/lib/auth/sessionService";
import { selectedWorkspaceId } from "@/lib/authorization/workspaceSelection";
import { getWorkspaceAccess } from "@/lib/authorization/workspaceAccess";
import { DashboardCustomization } from "@/components/DashboardPanels";
import ModuleShortcuts from "@/components/ModuleShortcuts";
import PreferencesLogout from "@/components/PreferencesLogout";

export const metadata = { title: "Preferences | OPSM" };
export const dynamic = "force-dynamic";

const card = "min-w-0 space-y-4 rounded-2xl border border-[#294A70] bg-[#10263E] p-5 sm:p-6";
const heading = "text-lg font-semibold text-[#E8F2FF]";
const action = "inline-flex rounded-lg border border-[#416D91] px-3 py-2 text-sm text-[#E8F2FF] hover:bg-[#173B5B]";

export default async function PreferencesPage() {
  const token = await getSessionCookie();
  const session = token ? await validateSession(token) : null;
  if (!session) redirect("/login");

  const workspaceId = await selectedWorkspaceId(session.user.id, session.id);
  const access = workspaceId ? await getWorkspaceAccess(session.user.id, workspaceId) : null;

  return (
    <main className="min-h-screen bg-[#071525] text-[#E8F2FF]">
      <header className="border-b border-[#1C4264] bg-[#091B30] px-6 py-5 sm:px-10">
        <h1 className="text-2xl font-semibold tracking-tight">Preferences</h1>
      </header>
      <div className="mx-auto grid max-w-6xl gap-5 px-5 py-8 sm:px-10 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div className="space-y-5">
          <section className={card} aria-labelledby="dashboard-preferences">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 id="dashboard-preferences" className={heading}>Customize dashboard</h2>
              {access && <Link href="/" className={action}>View dashboard</Link>}
            </div>
            {access ? <DashboardCustomization key={access.workspaceId + ":" + access.userId} workspaceId={access.workspaceId} userId={access.userId} />
              : <p className="text-sm text-[#A7C4DC]">Select or create a workspace to customize its dashboard.</p>}
          </section>
          <section className={card} aria-labelledby="shortcut-preferences">
            <h2 id="shortcut-preferences" className={heading}>Keyboard shortcuts</h2>
            <p className="text-sm text-[#A7C4DC]">View and test navigation shortcuts. Press ? from a module to open shortcut help.</p>
            <ModuleShortcuts />
          </section>
        </div>
        <div className="space-y-5">
          <section className={card} aria-labelledby="profile-preferences">
            <h2 id="profile-preferences" className={heading}>Profile information</h2>
            <dl className="space-y-3">
              <div><dt className="text-xs text-[#A7C4DC]">Display name</dt><dd className="break-words text-sm">{session.user.displayName}</dd></div>
              <div><dt className="text-xs text-[#A7C4DC]">Email address</dt><dd className="break-all text-sm">{session.user.email}</dd></div>
              <div><dt className="text-xs text-[#A7C4DC]">Account status</dt><dd className="text-sm capitalize">{session.user.status}</dd></div>
            </dl>
          </section>
          <section className={card} aria-labelledby="workspace-preferences">
            <h2 id="workspace-preferences" className={heading}>Manage workspace</h2>
            <dl className="space-y-3">
              <div><dt className="text-xs text-[#A7C4DC]">Active workspace</dt><dd className="break-words text-sm">{access?.workspaceName ?? "No active workspace"}</dd></div>
              {access && <div><dt className="text-xs text-[#A7C4DC]">Your role</dt><dd className="text-sm capitalize">{access.role}</dd></div>}
            </dl>
            <Link href="/workspaces" className={action}>Manage workspaces</Link>
          </section>
          <section className={card} aria-labelledby="session-preferences">
            <h2 id="session-preferences" className={heading}>Session</h2>
            <PreferencesLogout />
          </section>
        </div>
      </div>
    </main>
  );
}
