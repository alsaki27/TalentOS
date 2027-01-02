# Account password sweep

Resets the password of each employer account that TalentOS holds no working password for, and saves it.
Workday only. No ticket is needed. The worker side is `scripts/sweep-account-passwords.cjs` in talent-os-ai.

`POST /api/browser-worker/v3/account-sweep` with the registered worker's key. Off unless both are true:

- `ACCOUNT_SWEEP_WORKER` is set to that worker's name. Unset it to switch the sweep off.
- Account recovery is on and not paused.

| action | does |
| --- | --- |
| `list` | Accounts the shared mailbox has had Workday mail for, with the sign-in site where a job link or email names it. |
| `start` | Opens an attempt. At most two per account in 24 hours. |
| `link` | The reset link from the shared mailbox, only if it arrived after the attempt and is on that employer's own site. |
| `save` | Saves the new password encrypted as `pending`, before the site gets it. Never over a confirmed one. |
| `confirm` | Marks it `confirmed` after a sign-in with it worked. |

No migration. Passwords go to `candidate_employer_credentials`; each attempt is a `reset_submitted` row in
`candidate_employer_account_events`. Passwords and links are never logged.
