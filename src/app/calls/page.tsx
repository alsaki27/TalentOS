"use client";

import { CallAccess } from "@/components/calls/CallAccess";
import { CallList } from "@/components/calls/CallList";

export default function CallsPage() {
  return (
    <>
      <div className="page-header">
        <div>
          <h1>Calls</h1>
          <div className="page-kicker">Recordings, transcripts, minutes and action items.</div>
        </div>
      </div>
      <CallList allowQueue />
      <CallAccess />
    </>
  );
}
