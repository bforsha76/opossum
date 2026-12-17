import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import OpossumSidebar from "@/components/OpossumSidebar";
import { NotificationProvider } from "@/components/ui/OpossumFeedback";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Opossum CORE",
  description:
    "Opossum CORE — the central workspace for an integrated, AI-enabled business management ecosystem.",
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
