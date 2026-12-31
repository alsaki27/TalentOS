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

`STAFF_SIGN_IN_CODE_EMAILS` holds staff addresses. Set it as a Worker secret or
in the dashboard, not in `wrangler.toml`, which is public.

## Limits

- A sign-in code: 5 tries, 3 resends, 10 minutes. One account: 5 codes in 15
  minutes and 15 wrong codes in an hour across all its sign-ins. A password
  reset or "sign out everywhere" clears the wrong-code count.
- An authenticator code works once.
- Forgot password: 10 requests per caller address in 15 minutes; 3 links per
  account in 15 minutes and 10 a day. A reset link sent by an admin is never
  held back by these.
- The account owner is emailed after a password reset, a password change and an
  email change (the old address is told).

## If someone cannot get in

1. An admin opens Team, then "One-time code" for that person. It works once,
   for 15 minutes, after their password.
2. If codes do not arrive for anyone, an admin can use "Mark as automation" per person, or
   set `STAFF_SIGN_IN_CODES=off` and deploy. Nothing else changes.
3. If no admin can sign in, step 2's switch is the way back in. It needs
   Cloudflare access, not a TalentOS sign-in.

Before re-running the read-only ChatGPT audit grants, keep `staff_account_tokens`
and the `totp_secret_encrypted` column out of them.
