// src/app/layout.tsx
import "./globals.css";
import { cookies } from "next/headers";
import NavBar from "./NavBar";
import ChatWidget from "./ChatWidget";
import ThemeProvider from "./ThemeProvider";
import AuthGate from "./AuthGate";
import ConfirmEmailBanner from "@/components/account/ConfirmEmailBanner";
import { isAiApplyQueueEnabled } from "@/lib/aiApplyQueue";
import { envFlag } from "@/server/runtimeConfig";

export const metadata = {
  title: "Skarion Tracker",
  description: "Candidate and job application tracking",
};

import { Inter } from "next/font/google";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });

export default function RootLayout({ children }: { children: React.ReactNode }) {
  cookies();
  return (
    <html lang="en" suppressHydrationWarning className={`${inter.variable} dark`}>
      <body className="font-sans">
        <ThemeProvider>
          <AuthGate />
          <NavBar aiApplyEnabled={isAiApplyQueueEnabled()} />
          <main className="page">
            {envFlag("STAFF_ACCOUNTS_ENABLED") && <ConfirmEmailBanner />}
            {children}
          </main>
          <ChatWidget />
        </ThemeProvider>
      </body>
    </html>
  );
}
