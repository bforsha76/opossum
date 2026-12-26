import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";
import OpossumSidebar from "@/components/OpossumSidebar";
import { NotificationProvider } from "@/components/ui/OpossumFeedback";

const geistSans = localFont({
  src: "../../public/fonts/opossum-geist/geist-latin.woff2",
  variable: "--font-geist-sans",
  weight: "100 900",
  style: "normal",
  display: "swap",
});

const geistMono = localFont({
  src: "../../public/fonts/opossum-geist/geist-mono-latin.woff2",
  variable: "--font-geist-mono",
  weight: "100 900",
  style: "normal",
  display: "swap",
  adjustFontFallback: false,
  fallback: ["ui-monospace", "Consolas", "monospace"],
});

export const metadata: Metadata = {
  title: "OPSM CORE",
  description:
    "OPSM CORE — the central workspace for an integrated, AI-enabled business management ecosystem.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full">
        <NotificationProvider>
        <div className="min-h-screen bg-[#071525] md:flex">
          <OpossumSidebar />

          <div className="min-w-0 flex-1 bg-[#071525]">
  {children}
</div>
        </div>
      </NotificationProvider>
      <ReturnSuspense fallback={null}><OpossumModuleReturn /></ReturnSuspense>
      <GlobalModuleKeys /></body>
    </html>
  );
}
import { Suspense as ReturnSuspense } from "react";
import OpossumModuleReturn from "@/components/OpossumModuleReturn";
import {GlobalModuleKeys} from "@/components/ModuleShortcuts";

// OPOSSUM module shortcuts v2
