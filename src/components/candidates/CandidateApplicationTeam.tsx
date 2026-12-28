"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { ApplicationTeamMember } from "@/server/services/candidateApplicationTeam";
import styles from "./CandidateProfileOverview.module.css";

interface Team { members: ApplicationTeamMember[]; version: string; options?: ApplicationTeamMember[] }

export function CandidateApplicationTeam({candidateId,canManage}: {candidateId:string;canManage:boolean}) {
  const endpoint = `/api/candidates/${encodeURIComponent(candidateId)}/application-team`;
  const [team,setTeam] = useState<Team | null>(null);
  const [editing,setEditing] = useState(false);
  const [manager,setManager] = useState("");
  const [secondaryManager,setSecondaryManager] = useState("");
  const [grunters,setGrunters] = useState<string[]>([]);
  const [version,setVersion] = useState(0);
  const [loading,setLoading] = useState(true);
  const [error,setError] = useState("");
  const [notice,setNotice] = useState("");
  const [saving,setSaving] = useState(false);
  const savingRef = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError("");
    async function load() {
      try {
        const res = await fetch(endpoint + (editing ? "?options=1" : ""),{signal:controller.signal,cache:"no-store"});
        if (!res.ok) throw new Error("Could not load the application team.");
        const data: Team = await res.json();
        if (controller.signal.aborted) return;
        setTeam(data);
        setManager(data.members.find(m => m.assignmentRole === "manager")?.userId ?? "");
        setSecondaryManager(data.members.find(m => m.assignmentRole === "secondary_manager")?.userId ?? "");
        setGrunters(data.members.filter(m => m.assignmentRole === "grunter").map(m => m.userId));
      } catch (e) {
        if (!controller.signal.aborted) { setTeam(null); setError(e instanceof Error ? e.message : "Could not load the team."); }
      } finally { if (!controller.signal.aborted) setLoading(false); }
    }
    void load();
    return () => controller.abort();
  },[endpoint,editing,version]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!team || savingRef.current) return;
    savingRef.current = true; setSaving(true); setError(""); setNotice("");
    try {
      const res = await fetch(endpoint,{method:"PUT",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({primaryManagerId:manager || null,secondaryManagerId:secondaryManager || null,grunterIds:grunters,version:team.version})});
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "Could not save the application team.");
      }
      setEditing(false); setNotice("Application team saved.");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save the team."); }
    finally { savingRef.current = false; setSaving(false); }
  }
  const choices = [...team?.options ?? [], ...team?.members.filter(m => !m.eligible) ?? []];
  const managerChoices = choices.filter(m => m.assignmentRole !== "grunter");
  const memberLabel = (m: ApplicationTeamMember) => m.name + (m.eligible ? "" : " (unavailable)");
  return <section className={styles.compactCard} aria-labelledby="candidate-application-team">
    <div className={styles.compactHeader}>
      <h2 id="candidate-application-team">Application team</h2>
      {canManage && !editing && !loading && team && <button className="btn-outline btn-sm" onClick={() => {
        setEditing(true); setNotice(""); setError("");
      }}>Edit assignments</button>}
    </div>
    <p className="muted">Assigned staff receive notifications when an application needs human action.</p>
    {loading && <p role="status">Loading assignments…</p>}
    {error && <p role="alert">{error} <button type="button" className="btn-outline btn-sm" disabled={saving}
      onClick={() => setVersion(v=>v+1)}>Reload assignments</button></p>}
    {notice && <p role="status">{notice}</p>}
    {team && !loading && (editing ? <form onSubmit={save} className={styles.teamForm}>
      <div className={styles.managerFields}>
        {[
          { label: "Primary Manager", value: manager, other: secondaryManager, select: setManager },
          { label: "Secondary Manager", value: secondaryManager, other: manager, select: setSecondaryManager },
        ].map(({ label, value, other, select }) => (
          <label key={label}>{label}
            <select className="input" disabled={saving} value={value} onChange={e=>select(e.target.value)}>
              <option value="">Unassigned</option>
              {managerChoices.map(m => (
                <option key={m.userId} value={m.userId} disabled={!m.eligible || m.userId === other}>
                  {memberLabel(m)}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <fieldset disabled={saving}><legend>Application Engineers (AE)</legend>
        {choices.filter(m=>m.assignmentRole==="grunter").map(m=><label key={m.userId} className={styles.teamChoice}>
          <input type="checkbox" checked={grunters.includes(m.userId)} disabled={!m.eligible && !grunters.includes(m.userId)}
            onChange={e=>{
              const checked = e.target.checked;
              setGrunters(ids=>checked ? [...ids,m.userId] : ids.filter(id=>id!==m.userId));
            }} />
          {memberLabel(m)}</label>)}
        {!choices.some(m=>m.assignmentRole==="grunter") && <p className="muted">No active Application Engineers available.</p>}
      </fieldset>
      <div className="action-group"><button type="submit" className="btn-primary btn-sm" disabled={saving}>{saving ? "Saving…" : "Save assignments"}</button>
        <button type="button" className="btn-outline btn-sm" disabled={saving} onClick={()=>setEditing(false)}>Cancel</button></div>
    </form> : <dl className={styles.teamSummary}>
      <div><dt>Primary Manager</dt><dd>{team.members.filter(m=>m.assignmentRole==="manager").map(memberLabel).join(", ") || "Unassigned"}</dd></div>
      <div><dt>Secondary Manager</dt><dd>{team.members.filter(m=>m.assignmentRole==="secondary_manager").map(memberLabel).join(", ") || "Unassigned"}</dd></div>
      <div><dt>Application Engineers (AE)</dt><dd>{team.members.filter(m=>m.assignmentRole==="grunter").map(memberLabel).join(", ") || "Unassigned"}</dd></div>
    </dl>)}
  </section>;
}
