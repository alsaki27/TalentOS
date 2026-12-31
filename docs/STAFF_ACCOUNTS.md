# Staff accounts: invites, reset, profile and sign-in codes

Everything is off by default. With the switches off, sign-in behaves as before,
the new endpoints answer 404 and no new column is read.

## Switches (`wrangler.toml` `[vars]`)

| Variable | Values | Effect |
| --- | --- | --- |
| `STAFF_ACCOUNTS_ENABLED` | `false` / `true` | Invites, forgot password, name, photo, email confirmation, last sign-in, "sign out everywhere" |
| `STAFF_SIGN_IN_CODES` | `off`, `chosen`, `admins`, `confirmed` | Who is asked for a code after the password or Google sign-in |
| `STAFF_SIGN_IN_CODE_EMAILS` | comma-separated addresses | The volunteers for `chosen`; also asked in `admins` |

A person is asked for a code only if they have confirmed their email or set up an
authenticator app, and are not marked as automation. So a mailbox that does not
work cannot lock anyone out. Setting `STAFF_SIGN_IN_CODES` to `off` stops codes.

## Turning it on, in order

1. Apply `sql/neon_fixes/233_staff_accounts.sql` (additive). Do this first.
2. Fix wrong account emails. Mark automation accounts after step 3.
3. Set `STAFF_ACCOUNTS_ENABLED=true`. Test a reset link and an invite to yourself.
4. Ask everyone to confirm their email (a banner reminds them).
5. `chosen` with one or two addresses, then `admins`, then `confirmed`.

The mail sender is the existing Microsoft 365 setup (`MS_GRAPH_*`).

Before re-running the read-only ChatGPT audit grants, keep `staff_account_tokens`
and the `totp_secret_encrypted` column out of them.
