import { Suspense } from "react";
import { requireCurrentWorkspace } from "@/lib/authorization/currentWorkspace";
import TimeClock from "./TimeClock";

async function PeopleTime() {
  const access = await requireCurrentWorkspace();
  return <TimeClock key={`${access.workspaceId}:${access.userId}:${access.role}`} workspaceId={access.workspaceId} />;
}

export default function PeopleTimePage() {
  return (
    <Suspense fallback={<p role="status" className="p-6">Loading the time clock…</p>}>
      <PeopleTime />
    </Suspense>
  );
}

// OPOSSUM reviewed time closeout v1
