"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";

type VerificationState = "ready" | "verifying" | "success" | "error";

function VerificationContent() {
  const searchParams = useSearchParams();
  const token = searchParams.get("token");

  const [status, setStatus] = useState<VerificationState>("ready");
  const [message, setMessage] = useState(
    "Click the button below to verify your email address."
  );

  async function verifyEmail() {
    if (status !== "ready" && status !== "error") {
      return;
    }

    if (!token || token.length > 256) {
      setStatus("error");
      setMessage("This verification link is missing a valid token.");
      return;
    }

    setStatus("verifying");
    setMessage("We're securely verifying your email address.");

    try {
      const response = await fetch("/api/verify-email", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        cache: "no-store",
        body: JSON.stringify({ token }),
      });

      const data = await response.json();

      if (response.ok && data.success) {
        setStatus("success");
        setMessage(
          "Your email address has been successfully verified. You can now sign in to Opossum."
        );
      } else {
        setStatus("error");
        setMessage(
          data.message || "We couldn't verify your email address."
        );
      }
    } catch {
      setStatus("error");
      setMessage(
        "We couldn't connect to Opossum. Please try again."
      );
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#f4f3ed] px-6 py-12 text-[#27342d]">
      <section className="w-full max-w-md rounded-2xl border border-[#dfe3dc] bg-white p-8 shadow-sm">
        <div className="mb-8 text-center">
          <div className="mb-3 text-3xl font-semibold tracking-[0.2em]">
            OPOSSUM
          </div>

          <p className="text-sm tracking-wide text-[#778278]">
            CORE WORKSPACE
          </p>
        </div>

        <div className="mb-6 text-center">
          {status === "verifying" && (
            <div className="mx-auto mb-5 h-10 w-10 animate-spin rounded-full border-4 border-[#dfe3dc] border-t-[#718b78]" />
          )}

          {status === "success" && (
            <div className="mx-auto mb-5 flex h-12 w-12 items-center justify-center rounded-full bg-[#e7efe7] text-2xl text-[#54745c]">
              &#10003;
            </div>
          )}

          {status === "error" && (
            <div className="mx-auto mb-5 flex h-12 w-12 items-center justify-center rounded-full bg-[#f7e9e5] text-2xl text-[#a65e4c]">
              !
            </div>
          )}

          <h1 className="text-2xl font-semibold">
            {status === "ready" && "Verify your email"}
            {status === "verifying" && "Verifying email"}
            {status === "success" && "Email verified"}
            {status === "error" && "Verification unsuccessful"}
          </h1>

          <p className="mt-3 text-sm leading-6 text-[#6d786f]">
            {message}
          </p>
        </div>

        {status === "ready" && (
          <button
            type="button"
            onClick={verifyEmail}
            className="block w-full rounded-lg bg-[#526f5a] px-5 py-3 text-center text-sm font-medium text-white transition hover:bg-[#405b48]"
          >
            Verify Email Address
          </button>
        )}

        {status === "verifying" && (
          <p className="text-center text-xs text-[#89938a]">
            Please wait while we securely validate your link.
          </p>
        )}

        {status === "success" && (
          <Link
            href="/login"
            className="block w-full rounded-lg bg-[#526f5a] px-5 py-3 text-center text-sm font-medium text-white transition hover:bg-[#405b48]"
          >
            Continue to sign in
          </Link>
        )}

        {status === "error" && (
          <div className="space-y-3">
            <button
              type="button"
              onClick={verifyEmail}
              className="block w-full rounded-lg bg-[#526f5a] px-5 py-3 text-center text-sm font-medium text-white transition hover:bg-[#405b48]"
            >
              Try Again
            </button>

            <Link
              href="/login"
              className="block w-full text-center text-sm text-[#526f5a] underline"
            >
              Return to Sign In
            </Link>
          </div>
        )}
      </section>
    </main>
  );
}

export default function VerifyEmailPage() {
  return (
    <Suspense
      fallback={
        <main className="flex min-h-screen items-center justify-center bg-[#f4f3ed] text-[#27342d]">
          <p>Loading verification...</p>
        </main>
      }
    >
      <VerificationContent />
    </Suspense>
  );
}