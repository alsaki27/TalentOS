/** The saved checkbox is authoritative. Older documents may only have an end date. */
type EmploymentStatus = { current?: unknown; isCurrent?: unknown; endDate?: unknown };

export function savedCurrentFlag(role?: EmploymentStatus | null): boolean | undefined {
  if (typeof role?.isCurrent === "boolean") return role.isCurrent;
  if (typeof role?.current === "boolean") return role.current;
}

export function isPresentEndDate(value: unknown): boolean {
  return typeof value === "string" && value.trim().toLowerCase() === "present";
}

export function employmentEndDate(value: string | null | undefined, selected: boolean): string | null {
  if (selected) return "Present";
  return isPresentEndDate(value) ? null : value || null;
}

export function currentExperienceIndices(roles: readonly (EmploymentStatus | null | undefined)[]): ReadonlySet<number> {
  const selected = new Set<number>();
  roles.forEach((role, index) => {
    if (savedCurrentFlag(role) === true) selected.add(index);
  });
  if (!selected.size) {
    // Keep the prior fallback for legacy records with only a text end date.
    const legacy = roles.findIndex(role => savedCurrentFlag(role) === undefined && isPresentEndDate(role?.endDate));
    if (legacy >= 0) selected.add(legacy);
  }
  return selected;
}
