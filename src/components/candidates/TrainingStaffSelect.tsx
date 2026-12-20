import { useId } from "react";

export interface TrainingStaffMember {
  id: string;
  name: string;
  role: string;
}

interface TeamProfile {
  user_id: string;
  display_name: string | null;
  email: string | null;
  role_label: string;
  is_active: boolean;
}

export async function loadTrainingStaff(signal: AbortSignal): Promise<TrainingStaffMember[]> {
  const response = await fetch("/api/users", { cache: "no-store", signal });
  if (!response.ok) throw new Error("Could not load team members.");

  const profiles: TeamProfile[] = await response.json();
  return profiles
    .filter((profile) => profile.is_active === true)
    .map((profile) => ({
      id: profile.user_id,
      name: profile.display_name?.trim() || profile.email?.trim() || "Unnamed team member",
      role: profile.role_label,
    }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.role.localeCompare(b.role) || a.id.localeCompare(b.id));
}

export function TrainingStaffSelect({
  label,
  members,
  memberId,
  onChange,
  savedName,
}: {
  label: string;
  members: TrainingStaffMember[];
  memberId: string;
  onChange: (id: string) => void;
  savedName?: string | null;
}) {
  const inputId = useId();
  const matches = savedName ? members.filter((member) => member.name === savedName) : [];
  const savedMember = matches.length === 1 ? matches[0] : undefined;
  const showSavedName = !!savedName && !savedMember;

  return (
    <>
      <label htmlFor={inputId} style={{ fontSize: 12 }}>{label}</label>
      <select
        id={inputId}
        className="input"
        value={memberId || savedMember?.id || ""}
        onChange={(event) => onChange(event.target.value)}
        disabled={!members.length}
      >
        <option value="" disabled={!showSavedName}>
          {showSavedName ? `${savedName} (saved evaluator)` : "Select a team member"}
        </option>
        {members.map((member) => (
          <option key={member.id} value={member.id}>{member.name} — {member.role}</option>
        ))}
      </select>
    </>
  );
}
