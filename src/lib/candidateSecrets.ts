/** Removes the password hash from a candidate row before it is sent to staff. */
export function withoutPasswordHash<T extends object | null | undefined>(row: T): T {
  if (!row) return row;
  const { password_hash: _hash, ...rest } = row as Record<string, unknown>;
  return rest as T;
}

/** For API-key clients: also drops the portal sign-in link and SSN columns. */
export function publicCandidate<T extends object | null | undefined>(row: T): T {
  if (!row) return row;
  return Object.fromEntries(
    Object.entries(row).filter(([key]) => !/^(password_hash|portal_token$)|ssn/i.test(key)),
  ) as T;
}
