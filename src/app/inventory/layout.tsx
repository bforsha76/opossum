import { Suspense, type ReactNode } from "react";
import { requireCurrentWorkspace } from "@/lib/authorization/currentWorkspace";

async function ProtectedInventoryLayout({
  children,
}: {
  children: ReactNode;
}) {
  await requireCurrentWorkspace();

  return <>{children}</>;
}

export default function InventoryLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <Suspense
      fallback={
        <main className="flex min-h-screen items-center justify-center bg-[#071525] text-[#93C5FD]">
          <p role="status" className="text-sm font-medium">
            Resolving Inventory workspace...
          </p>
        </main>
      }
    >
      <ProtectedInventoryLayout>
        {children}
      </ProtectedInventoryLayout>
    </Suspense>
  );
}