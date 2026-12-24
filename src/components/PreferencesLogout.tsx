"use client";

import { useState } from "react";

export default function PreferencesLogout() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function logout() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/auth/logout", {
        method: "POST",
        credentials: "same-origin",
      });
      if (!response.ok) throw new Error("Logout failed.");
      window.location.replace("/login");
    } catch {
      setError("Unable to log out. Please try again.");
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2">
      <button type="button" disabled={busy} onClick={() => void logout()}
        className="rounded-lg border border-[#99545D] bg-[#482832] px-4 py-2 text-sm font-semibold text-[#FFE0E2] hover:bg-[#65313B] disabled:opacity-50">
        {busy ? "Logging out…" : "Log out"}
      </button>
      {error && <p role="alert" className="text-sm text-rose-200">{error}</p>}
    </div>
  );
}
