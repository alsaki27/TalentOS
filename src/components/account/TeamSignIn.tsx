"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { isAssignableTeamRole, TEAM_ROLE_DEFINITIONS, TEAM_ROLE_KEYS } from "@/lib/auth-edge";
import { send } from "./api";

interface Member {
  user_id: string; display_name: string; email: string; is_active: boolean;
  email_confirmed_at: string | null; last_login_at: string | null; code_exempt: boolean;
  authenticator: boolean; has_photo: boolean;
}
interface Invite { id: string; email: string; display_name: string; expired: boolean; role: string; role_variant: string | null }

const day = (value: string | null) => (value ? new Date(value).toLocaleDateString() : "never");

/** Invites and sign-in help for admins. Shows nothing while the feature is off. */
export default function TeamSignIn() {
  const [members, setMembers] = useState<Member[] | null>(null);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [codes, setCodes] = useState("off");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("");
  const [message, setMessage] = useState({ error: "", success: "" });

  const load = useCallback(async () => {
    const status = await send("/api/users/sign-in-status", "GET");
    if (!status.ok) return;
    setMembers(status.data.members);
    setCodes(status.data.codes);
    const pending = await send("/api/users/invites", "GET");
    if (pending.ok) setInvites(pending.data);
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (!members) return null;

  async function invite(event: FormEvent) {
    event.preventDefault();
    const result = await send("/api/users/invites", "POST", { display_name: name, email, role });
    setMessage({ error: result.error, success: result.ok ? `Invite sent to ${email}.` : "" });
    if (result.ok) { setName(""); setEmail(""); setRole(""); }
    await load();
  }

  async function help(member: Member, action: string) {
    const result = await send(`/api/users/${member.user_id}/sign-in`, "POST", { action });
    const success = action === "one_time_code"
      ? `One-time code for ${member.display_name}: ${result.data.code} (works for ${result.data.minutes} minutes, after their password).`
      : action === "reset_link" ? `Reset link sent to ${member.email}.` : "Saved.";
    setMessage({ error: result.error, success: result.ok ? success : "" });
    await load();
  }

  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <h2 className="section-title">Invites and sign-in</h2>
      <p className="muted">Sign-in codes: {codes}. Confirmed emails: {members.filter((m) => m.is_active && m.email_confirmed_at).length} of {members.filter((m) => m.is_active).length}.</p>
      {message.error && <p className="form-error">{message.error}</p>}
      {message.success && <p className="form-success">{message.success}</p>}

      <form onSubmit={invite} style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 12 }}>
        <input aria-label="Name" placeholder="Name" required value={name} onChange={(e) => setName(e.target.value)} />
        <input aria-label="Email" type="email" placeholder="Email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <select aria-label="Role" required value={role} onChange={(e) => setRole(e.target.value)}>
          <option value="">Choose a role</option>
          {TEAM_ROLE_KEYS.filter(isAssignableTeamRole).map((key) => <option key={key} value={key}>{TEAM_ROLE_DEFINITIONS[key].label}</option>)}
        </select>
        <button className="btn-primary" type="submit">Send invite</button>
      </form>

      {invites.length > 0 && (
        <ul>
          {invites.map((pending) => (
            <li key={pending.id}>
              {pending.display_name} · {pending.email} · {pending.expired ? "expired" : "waiting"}{" "}
              <button type="button" className="btn btn-compact" onClick={async () => {
                const result = await send("/api/users/invites", "POST", { display_name: pending.display_name, email: pending.email, role: pending.role_variant ?? pending.role });
                setMessage({ error: result.error, success: result.ok ? "Invite sent again." : "" });
                await load();
              }}>Resend</button>{" "}
              <button type="button" className="btn btn-compact" onClick={async () => { await send(`/api/users/invites/${pending.id}`, "DELETE"); await load(); }}>Cancel</button>
            </li>
          ))}
        </ul>
      )}

      <div className="table-shell">
        <table className="table table-compact">
          <thead><tr><th>Person</th><th>Email confirmed</th><th>Last sign-in</th><th>Codes</th><th></th></tr></thead>
          <tbody>
            {members.filter((m) => m.is_active).map((member) => (
              <tr key={member.user_id}>
                <td>
                  {member.has_photo && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img alt="" src={`/api/account/photo/${member.user_id}`} width={24} height={24} style={{ borderRadius: "50%", objectFit: "cover", marginRight: 6, verticalAlign: "middle" }} />
                  )}
                  {member.display_name}<div className="muted">{member.email}</div>
                </td>
                <td>{member.email_confirmed_at ? day(member.email_confirmed_at) : "not yet"}</td>
                <td>{day(member.last_login_at)}</td>
                <td>{member.code_exempt ? "skipped (automation)" : member.authenticator ? "email or app" : "email"}</td>
                <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                  <button type="button" className="btn btn-compact" onClick={() => void help(member, "reset_link")}>Send reset link</button>{" "}
                  <button type="button" className="btn btn-compact" onClick={() => void help(member, "one_time_code")}>One-time code</button>{" "}
                  <button type="button" className="btn btn-compact" onClick={() => void help(member, member.code_exempt ? "require" : "exempt")}>{member.code_exempt ? "Ask for codes" : "Mark as automation"}</button>{" "}
                  <button type="button" className="btn btn-compact" onClick={() => void help(member, "sign_out")}>Sign out</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
