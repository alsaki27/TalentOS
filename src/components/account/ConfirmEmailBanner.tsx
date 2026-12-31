"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { send } from "./api";

/** A reminder, never a block: people who have not confirmed keep working as before. */
export default function ConfirmEmailBanner() {
  const pathname = usePathname() || "/";
  const [needed, setNeeded] = useState(false);
  const skip = pathname.startsWith("/portal") || ["/login", "/invite", "/reset-password", "/account", "/resume-print"].includes(pathname);

  useEffect(() => {
    if (skip) return;
    void send("/api/account", "GET").then(({ ok, data }) => setNeeded(Boolean(ok && data.enabled && !data.email_confirmed_at)));
  }, [skip, pathname]);

  if (skip || !needed) return null;
  return (
    <p className="card" role="status" style={{ marginBottom: 12 }}>
      Please confirm your email so you can receive sign-in codes. <Link href="/account">Confirm now</Link>
    </p>
  );
}
