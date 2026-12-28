"use client";

import { useCallback, useEffect, useState } from "react";

export default function VeryLargeCompaniesPage() {
  const [companies, setCompanies] = useState<string[] | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const call = useCallback(async (method: string, company?: string) => {
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/very-large-companies", {
        method, cache: "no-store",
        ...(company ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: company }) } : {}),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load the list.");
      setCompanies(data.companies);
      return true;
    } catch (err: any) {
      setError(err.message || "Could not load the list.");
      return false;
    } finally { setBusy(false); }
  }, []);

  useEffect(() => { void call("GET"); }, [call]);

  return (
    <main style={{ maxWidth: 640, margin: "0 auto", padding: 24 }}>
      <h1>Very large companies</h1>
      <p>Anyone adding a ticket for a company on this list is warned and has to type their name. These tickets also stay out of Muse.</p>
      <p>Only the whole name counts, so add each spelling a job posting uses. Endings like Inc or LLC are ignored.</p>
      <form onSubmit={async (event) => { event.preventDefault(); if (await call("POST", name)) setName(""); }} style={{ display: "flex", gap: 8 }}>
        <input aria-label="Company name" value={name} onChange={(event) => setName(event.target.value)} placeholder="Company name" style={{ flex: 1 }} />
        <button className="btn-primary" type="submit" disabled={busy || !name.trim()}>Add</button>
      </form>
      {error && <p role="alert">{error}</p>}
      {!companies ? <p>Loading…</p> : (
        <ul style={{ listStyle: "none", padding: 0 }}>
          {companies.map((company) => (
            <li key={company} style={{ display: "flex", justifyContent: "space-between", padding: "6px 0", borderBottom: "1px solid var(--border)" }}>
              <span>{company}</span>
              <button className="btn-secondary" disabled={busy} onClick={() => { if (window.confirm(`Stop warning about ${company}?`)) void call("DELETE", company); }}>Remove</button>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
