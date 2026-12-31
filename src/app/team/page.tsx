"use client";

import { FormEvent, type MouseEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  Briefcase,
  ChevronDown,
  Code2,
  MoreHorizontal,
  Search,
  Shield,
  Trash2,
  Users,
  UserPlus,
  X,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { cn } from "../../lib/utils";
import { isAssignableTeamRole, TEAM_ROLE_DEFINITIONS, TEAM_ROLE_KEYS } from "@/lib/auth-edge";
import { matchesTeamMemberFilters, type TeamRoleGroupFilter, type TeamStatusFilter } from "@/lib/teamMemberFilters";
import styles from "./team.module.css";
import TeamSignIn from "@/components/account/TeamSignIn";

interface TeamMember {
  user_id: string;
  display_name: string;
  email: string | null;
  role: string;
  role_key?: string;
  role_label?: string;
  is_active: boolean;
}

interface MeResponse {
  profile: {
    user_id: string;
    role: string;
  };
}

const roleOptions = TEAM_ROLE_KEYS.map((value) => {
  const definition = TEAM_ROLE_DEFINITIONS[value];
  const icon = definition.accessRole === "admin" ? Shield : definition.accessRole === "manager" ? Briefcase : Code2;
  return { value, label: definition.label, icon };
});

const REPEATED_TAP_WINDOW_MS = 500;
const assignableRoleOptions = roleOptions.filter(option => isAssignableTeamRole(option.value));

function roleLabel(role: string) {
  return roleOptions.find((r) => r.value === role)?.label || role;
}

function roleIcon(role: string) {
  const Icon = roleOptions.find((r) => r.value === role)?.icon || Users;
  return Icon;
}

function roleRank(role: string) {
  if (role === "admin") return 0;
  if (["manager", "co_manager", "application_engineer_manager_reviewer"].includes(role)) return 1;
  return 2;
}

function initials(name: string) {
  return name
    .split(" ")
    .map((n) => n[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);
}

export default function TeamPage() {
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [me, setMe] = useState<MeResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState("");
  const [formError, setFormError] = useState("");
  const [formSaving, setFormSaving] = useState(false);
  const [actionId, setActionId] = useState("");
  const [memberToDelete, setMemberToDelete] = useState<TeamMember | null>(null);
  const [deleteConfirmation, setDeleteConfirmation] = useState("");
  const [deleteError, setDeleteError] = useState("");
  const [deleteSaving, setDeleteSaving] = useState(false);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const lastMenuOpen = useRef<{ memberId: string; time: number } | null>(null);
  const [pendingRole, setPendingRole] = useState<{ member: TeamMember; newRole: string } | null>(null);
  const [roleError, setRoleError] = useState("");
  const roleTrigger = useRef<HTMLButtonElement | null>(null);
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [search, setSearch] = useState("");
  const [roleGroup, setRoleGroup] = useState<TeamRoleGroupFilter>("all");
  const [statusFilter, setStatusFilter] = useState<TeamStatusFilter>("all");

  useEffect(() => {
    load();
  }, []);

  function isValidEmail(email: string) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  }

  function toggleMemberMenu(event: MouseEvent<HTMLButtonElement>, memberId: string) {
    if (event.ctrlKey) return;
    if (openMenuId === memberId) {
      const previous = lastMenuOpen.current;
      // Touch browsers can report two single clicks for one double tap.
      const repeatedTap = event.detail > 0 && previous?.memberId === memberId
        && event.timeStamp - previous.time < REPEATED_TAP_WINDOW_MS;
      if (event.detail > 1 || repeatedTap) return;
      setOpenMenuId(null);
    } else {
      lastMenuOpen.current = { memberId, time: event.timeStamp };
      setOpenMenuId(memberId);
    }
  }

  async function load() {
    setLoading(true);
    setFeedback(null);
    try {
      const [usersRes, meRes] = await Promise.all([
        fetch("/api/users", { cache: "no-store" }),
        fetch("/api/bootstrap", { cache: "no-store" }),
      ]);
      if (!usersRes.ok) {
        throw new Error("Could not load team members.");
      }
      const users = (await usersRes.json()) as TeamMember[];
      setMembers(users);
      if (meRes.ok) {
        setMe(await meRes.json());
      }
    } catch (err: any) {
      setFeedback({ kind: "error", text: err.message || "Could not load team members." });
    } finally {
      setLoading(false);
    }
  }

  const visibleMembers = useMemo(
    () => [...members]
      .filter((member) => matchesTeamMemberFilters(member, { search, roleGroup, status: statusFilter }))
      .sort((a, b) => {
        const aRank = roleRank(a.role_key ?? a.role);
        const bRank = roleRank(b.role_key ?? b.role);
        if (aRank !== bRank) return aRank - bRank;
        return (a.display_name || a.email || "").localeCompare(b.display_name || b.email || "");
      }),
    [members, search, roleGroup, statusFilter]
  );

  async function createMember(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError("");
    setFeedback(null);

    if (!name.trim()) {
      setFormError("Name is required.");
      return;
    }
    if (!isValidEmail(email)) {
      setFormError("Please enter a valid email address.");
      return;
    }
    if (password.length < 8) {
      setFormError("Temporary password must be at least 8 characters.");
      return;
    }

    setFormSaving(true);
    const res = await fetch("/api/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        display_name: name.trim(),
        email: email.trim().toLowerCase(),
        password,
        role,
      }),
    });
    setFormSaving(false);

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setFormError(data.error || "Could not create user.");
      return;
    }

    const created = (await res.json()) as TeamMember;
    setMembers((current) => [...current, created]);
    setName("");
    setEmail("");
    setPassword("");
    setRole("");
    setModalOpen(false);
    setFeedback({ kind: "success", text: "User created." });
  }

  function selectRole(member: TeamMember, newRole: string) {
    if (newRole === (member.role_key ?? member.role)) return;
    roleTrigger.current = document.getElementById(`member-actions-${member.user_id}`) as HTMLButtonElement | null;
    setRoleError("");
    setPendingRole({ member, newRole });
  }

  async function confirmRoleChange() {
    if (!pendingRole || actionId) return;
    const { member, newRole } = pendingRole;
    setActionId(member.user_id);
    setRoleError("");
    setFeedback(null);
    try {
      const res = await fetch(`/api/users/${member.user_id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: newRole }),
      });
      const updated = await res.json().catch(() => null);
      if (!res.ok || updated?.user_id !== member.user_id) {
        throw new Error(updated?.error || "Could not update role. Refresh the team list and try again.");
      }
      setMembers((current) => current.map((m) => m.user_id === updated.user_id ? updated : m));
      setFeedback({ kind: "success", text: `Updated ${updated.display_name} to ${updated.role_label || roleLabel(newRole)}.` });
      setPendingRole(null);
    } catch (error) {
      setRoleError(error instanceof Error ? error.message : "Could not update role.");
    } finally {
      setActionId("");
    }
  }

  async function toggleStatus(memberId: string) {
    const member = members.find((entry) => entry.user_id === memberId);
    if (!member) return;
    if (me?.profile.user_id === memberId && member.is_active) {
      setFeedback({ kind: "error", text: "You cannot deactivate your own account." });
      return;
    }

    setActionId(memberId);
    setFeedback(null);
    const res = await fetch(`/api/users/${memberId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ is_active: !member.is_active }),
    });
    setActionId("");
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setFeedback({ kind: "error", text: data.error || "Could not update status." });
      return;
    }
    const updated = (await res.json()) as TeamMember;
    setMembers((current) => current.map((m) => (m.user_id === memberId ? updated : m)));
    setFeedback({ kind: "success", text: updated.is_active ? "User activated." : "User deactivated." });
    setOpenMenuId(null);
  }

  async function permanentlyDeleteMember() {
    if (!memberToDelete || deleteConfirmation !== "DELETE") return;

    setDeleteSaving(true);
    setDeleteError("");
    try {
      const res = await fetch(`/api/users/${memberToDelete.user_id}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not delete team member.");

      setMembers((current) => current.filter((member) => member.user_id !== memberToDelete.user_id));
      setFeedback({ kind: "success", text: "User deleted. Past activity is preserved as Deleted member." });
      setMemberToDelete(null);
      setDeleteConfirmation("");
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : "Could not delete team member.");
    } finally {
      setDeleteSaving(false);
    }
  }

  return (
    <>
      <div className="page-header">
        <div>
          <h1>Team</h1>
          <p className="page-kicker">Manage users, passwords, and role-based access</p>
        </div>
        <button className="btn-primary flex items-center gap-2" onClick={() => setModalOpen(true)}>
          <UserPlus className="w-4 h-4" />
          Create User
        </button>
      </div>

      {feedback && <div className={`toast ${feedback.kind === "error" ? "toast-error" : ""}`}>{feedback.text}</div>}

      <div className="card" style={{ marginBottom: 16 }}>
        <p className="muted" style={{ margin: 0 }}>
          Admins manage team roles. All staff can edit candidate profiles and custom candidate activities.
          Managers, Co-managers, and Application Engineers (Reviewer &amp; Manager) can also manage candidate stages.
        </p>
      </div>

      <TeamSignIn />

      <section className={styles.directory} aria-labelledby="team-members-heading">
        <div className={styles.directoryHeader}>
          <div>
            <h2 id="team-members-heading" className="section-title flex items-center gap-2">
              <Users className="w-4 h-4 text-ink-soft" /> Team members
            </h2>
            <p className={styles.resultCount} aria-live="polite">
              {loading ? "Loading team members…" : `Showing ${visibleMembers.length} of ${members.length} members`}
            </p>
          </div>
          <button className="btn btn-compact" onClick={() => void load()} disabled={loading}>
            Refresh
          </button>
        </div>

        <div className={styles.filters} role="search" aria-label="Filter team members">
          <label className={styles.searchField}>
            <Search aria-hidden="true" size={17} />
            <span className={styles.visuallyHidden}>Search by name or email</span>
            <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search name or email" />
          </label>
          <label className={styles.selectField}>
            <span>Role group</span>
            <span className={styles.selectControl}>
              <select value={roleGroup} onChange={(event) => setRoleGroup(event.target.value as TeamRoleGroupFilter)}>
                <option value="all">All role groups</option>
                <option value="admin">Admin</option>
                <option value="manager">Manager access</option>
                <option value="application_engineer">Application Engineer access</option>
              </select>
              <ChevronDown aria-hidden="true" size={16} />
            </span>
          </label>
          <label className={styles.selectField}>
            <span>Status</span>
            <span className={styles.selectControl}>
              <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as TeamStatusFilter)}>
                <option value="all">All statuses</option>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
              <ChevronDown aria-hidden="true" size={16} />
            </span>
          </label>
          {(search || roleGroup !== "all" || statusFilter !== "all") && (
            <button className={styles.clearFilters} onClick={() => { setSearch(""); setRoleGroup("all"); setStatusFilter("all"); }}>
              Clear filters
            </button>
          )}
        </div>

        {loading ? (
          <div className={styles.loadingState}>Loading team members…</div>
        ) : members.length === 0 ? (
          <div className="empty">
            <Users className="w-8 h-8 text-ink-soft mx-auto mb-2" />
            No team members found.
          </div>
        ) : visibleMembers.length === 0 ? (
          <div className={styles.emptyState}>
            <Users aria-hidden="true" size={22} />
            <strong>No members match these filters</strong>
            <span>Try a different name, role group, or status.</span>
            <button className="btn btn-compact" onClick={() => { setSearch(""); setRoleGroup("all"); setStatusFilter("all"); }}>Clear filters</button>
          </div>
        ) : (
          <div className={styles.memberGrid}>
                  {visibleMembers.map((member) => {
                    const memberRoleKey = member.role_key ?? member.role;
                    const RoleIcon = roleIcon(memberRoleKey);
                    return (
                    <article key={member.user_id} className={styles.memberCard}>
                      <div className={styles.memberCardTop}>
                        <div className={styles.identity}>
                          <div className={styles.avatar} aria-hidden="true">
                            {initials(member.display_name || member.email || "User")}
                          </div>
                          <div className={styles.identityText}>
                            <div className={styles.memberName}>{member.display_name || member.email || "User"}</div>
                            {me?.profile.user_id === member.user_id && <span className={styles.youBadge}>You</span>}
                          </div>
                        </div>
                        <DropdownMenu
                          modal={false}
                          open={openMenuId === member.user_id}
                          onOpenChange={open => {
                            if (open) setOpenMenuId(member.user_id);
                            else setOpenMenuId(current => current === member.user_id ? null : current);
                          }}
                        >
                          <DropdownMenuTrigger asChild
                            onPointerDown={(event) => { if (event.button === 0 && !event.ctrlKey) event.preventDefault(); }}
                            onClick={event => toggleMemberMenu(event, member.user_id)}
                          >
                            <button
                              type="button"
                              id={`member-actions-${member.user_id}`}
                              className={styles.actionButton}
                              disabled={actionId === member.user_id}
                              aria-label={`Open actions for ${member.display_name || member.email || "user"}`}
                            >
                              <MoreHorizontal size={18} />
                            </button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="max-h-[var(--radix-dropdown-menu-content-available-height)] min-w-[220px] overflow-y-auto border-border bg-surface p-1 shadow-lg"
                            onInteractOutside={event => {
                              // The trigger handles its own toggle on click, after pointer-down.
                              if (document.getElementById(`member-actions-${member.user_id}`)?.contains(event.target as Node)) {
                                event.preventDefault();
                              }
                            }}
                            onCloseAutoFocus={event => { if (roleTrigger.current) event.preventDefault(); }}>
                            <DropdownMenuLabel className="px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-ink-soft">Change Role</DropdownMenuLabel>
                            {assignableRoleOptions.map(roleOption => (
                              <DropdownMenuItem
                                key={roleOption.value}
                                className={cn(
                                  "cursor-pointer gap-2 rounded-md px-2 py-1.5 text-sm text-ink focus:bg-bg focus:text-ink",
                                  memberRoleKey === roleOption.value && "bg-accent-soft text-accent focus:bg-accent-soft focus:text-accent"
                                )}
                                disabled={!me || me.profile.user_id === member.user_id || !!actionId}
                                onSelect={() => selectRole(member, roleOption.value)}
                              >
                                <roleOption.icon className="h-3.5 w-3.5" />{roleOption.label}
                              </DropdownMenuItem>
                            ))}
                            <DropdownMenuSeparator className="my-1 bg-border" />
                            <DropdownMenuItem className="cursor-pointer rounded-md px-2 py-1.5 text-sm text-ink focus:bg-bg focus:text-ink" onSelect={() => toggleStatus(member.user_id)}>
                              {member.is_active ? "Deactivate" : "Activate"}
                            </DropdownMenuItem>
                            <DropdownMenuSeparator className="my-1 bg-border" />
                            <DropdownMenuItem
                              className="cursor-pointer gap-2 rounded-md px-2 py-1.5 text-sm text-danger focus:bg-danger focus:text-white"
                              onSelect={() => { setDeleteError(""); setDeleteConfirmation(""); setMemberToDelete(member); }}
                              disabled={me?.profile.user_id === member.user_id}
                            >
                              <Trash2 className="h-3.5 w-3.5" />Permanently delete
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                      <div className={styles.memberEmail}>{member.email || "No email on file"}</div>
                      <div className={styles.cardFooter}>
                        <span className={styles.roleBadge}><RoleIcon size={14} />{member.role_label || roleLabel(memberRoleKey)}</span>
                        <span className={cn(styles.statusBadge, member.is_active ? styles.active : styles.inactive)}>
                          <span aria-hidden="true" className={styles.statusDot} />{member.is_active ? "Active" : "Inactive"}
                        </span>
                      </div>
                    </article>
                  )})}
          </div>
        )}
      </section>

      <Dialog open={!!pendingRole} onOpenChange={open => { if (!open && !actionId) setPendingRole(null); }}>
        {pendingRole && (
          <DialogContent className="bg-surface text-ink" onCloseAutoFocus={event => {
            event.preventDefault();
            roleTrigger.current?.focus({ preventScroll: true });
            roleTrigger.current = null;
          }}>
            <DialogTitle>Confirm role change</DialogTitle>
            <DialogDescription>
              Change <strong>{pendingRole.member.display_name || pendingRole.member.email}</strong> from{" "}
              <strong>{pendingRole.member.role_label || roleLabel(pendingRole.member.role_key ?? pendingRole.member.role)}</strong> to{" "}
              <strong>{roleLabel(pendingRole.newRole)}</strong>?
            </DialogDescription>
            {roleError && <p role="alert" className="text-danger">{roleError}</p>}
            <div className="modal-actions">
              <button type="button" disabled={!!actionId} onClick={() => setPendingRole(null)}>Cancel</button>
              <button type="button" className="btn-primary" disabled={!!actionId} onClick={confirmRoleChange}>
                {actionId ? "Saving…" : "Confirm change"}
              </button>
            </div>
          </DialogContent>
        )}
      </Dialog>

      {modalOpen && (
        <div className="modal-overlay" onClick={() => setModalOpen(false)}>
          <form className="modal" onSubmit={createMember} onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-bold text-ink">Create User</h2>
              <button
                type="button"
                className="p-1 rounded-md hover:bg-bg transition-colors"
                onClick={() => setModalOpen(false)}
              >
                <X className="w-4 h-4 text-ink-soft" />
              </button>
            </div>

            <div className="field-group">
              <label>Full Name *</label>
              <input
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setFormError("");
                }}
                placeholder="Jordan Lee"
                autoFocus
              />
            </div>

            <div className="field-group">
              <label>Email Address *</label>
              <input
                type="email"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  setFormError("");
                }}
                placeholder="colleague@company.com"
                className={cn(formError && "border-danger")}
              />
            </div>

            <div className="field-group">
              <label>Temporary Password *</label>
              <input
                type="password"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  setFormError("");
                }}
                placeholder="Minimum 8 characters"
              />
            </div>

            <div className="field-group">
              <label htmlFor="create-member-role">Role *</label>
              <select
                id="create-member-role"
                required
                value={role}
                onChange={(e) => setRole(e.target.value)}
              >
                <option value="" disabled>Select a role</option>
                {assignableRoleOptions.map((roleOption) => (
                  <option key={roleOption.value} value={roleOption.value}>
                    {roleOption.label}
                  </option>
                ))}
              </select>
            </div>

            {formError && (
              <p className="text-xs text-danger mt-1 flex items-center gap-1">
                <AlertCircle className="w-3 h-3" />
                {formError}
              </p>
            )}

            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setModalOpen(false)}>
                Cancel
              </button>
              <button
                type="submit"
                className="btn-primary flex items-center gap-2"
                disabled={formSaving}
              >
                <UserPlus className="w-4 h-4" />
                {formSaving ? "Creating…" : "Create User"}
              </button>
            </div>
          </form>
        </div>
      )}

      {memberToDelete && (
        <div
          className="modal-overlay"
          onClick={() => {
            if (!deleteSaving) {
              setMemberToDelete(null);
              setDeleteConfirmation("");
            }
          }}
        >
          <section
            className="modal"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="delete-member-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-start gap-3 mb-4">
              <div className="rounded-full p-2 text-danger" style={{ backgroundColor: "var(--danger-soft)" }}>
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div>
                <h2 id="delete-member-title" className="text-base font-bold text-ink">Permanently delete team member?</h2>
                <p className="muted mt-1 text-sm">{memberToDelete.display_name || memberToDelete.email || "This user"}{memberToDelete.email ? ` · ${memberToDelete.email}` : ""}</p>
              </div>
            </div>

            <div className="rounded-lg border border-border bg-bg p-3 text-sm text-ink-soft">
              <ul className="list-disc space-y-1 pl-5">
                <li>The account will be removed, and extension keys owned or created by this member will be revoked.</li>
                <li>Existing assignments to this member will be cleared.</li>
                <li>Past activity and audit history will remain, attributed to “Deleted member.”</li>
              </ul>
              <p className="mt-2 font-semibold text-danger">This action cannot be undone.</p>
            </div>

            <div className="field-group mt-4">
              <label htmlFor="delete-member-confirmation">Type DELETE to confirm</label>
              <input
                id="delete-member-confirmation"
                value={deleteConfirmation}
                onChange={(event) => {
                  setDeleteConfirmation(event.target.value);
                  setDeleteError("");
                }}
                autoComplete="off"
                autoFocus
                disabled={deleteSaving}
              />
            </div>

            {deleteError && <p className="text-xs text-danger mt-1">{deleteError}</p>}

            <div className="modal-actions">
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setMemberToDelete(null);
                  setDeleteConfirmation("");
                }}
                disabled={deleteSaving}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn-danger flex items-center gap-2"
                onClick={permanentlyDeleteMember}
                disabled={deleteSaving || deleteConfirmation !== "DELETE"}
              >
                <Trash2 className="h-4 w-4" />
                {deleteSaving ? "Deleting…" : "Delete permanently"}
              </button>
            </div>
          </section>
        </div>
      )}
    </>
  );
}
