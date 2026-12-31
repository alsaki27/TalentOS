"use client";

import { useState } from "react";
import { CallAccess } from "@/components/calls/CallAccess";
import { CallList } from "@/components/calls/CallList";

export default function CallsPage() {
  const [pending, setPending] = useState(0);
  return (
    <>
      <div className="page-header">
        <div>
          <h1>Calls</h1>
          <div className="page-kicker">Recordings, transcripts, minutes and action items.</div>
        </div>
        {pending > 0 && (
          <a href="#access-requests" className="btn">{pending === 1 ? "1 person is waiting for access" : `${pending} requests for access are waiting`}</a>
        )}
      </div>
      <CallList allowQueue />
      <CallAccess onPending={setPending} />
    </>
  );
}
