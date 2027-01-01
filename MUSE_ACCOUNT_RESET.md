# Muse password reset

`POST https://talent.skarion.com/api/extension/v1/muse-account-reset` with the Muse key
(`Authorization: Bearer ...`), `Content-Type: application/json` and `User-Agent: Muse/1.0`.
The ticket must be claimed by a Muse, unapplied, and its candidate active.
`siteOrigin` is the employer's sign-in site: Workday, UKG/UltiPro, iCIMS or Paycom.

1. Press "Forgot password" on the site.
2. `{"action":"read","applicationId":"...","siteOrigin":"https://..."}`. Repeat every 20 seconds for up to
   5 minutes while the reply is `waiting`. `found` gives `links` (or `code` with `"kind":"email_verification"`)
   from the newest authentic email of the last 30 minutes. `waiting` lists in `rejected` why recent emails were not used.
   The link is read from the mailbox at that moment. Nothing is stored, so it does not depend on the mail sync.
3. Set a new password, then `{"action":"save",...,"password":"..."}`. Keep the `versionId`.
4. Sign in, then `{"action":"outcome",...,"versionId":"...","outcome":"worked"}` (or `"failed"`).

## Saving any other login

Every login Muse creates or uses is saved, on any job site, so staff and the worker can open the same account:

`{"action":"save_login","applicationId":"...","siteOrigin":"https://...","password":"...","kind":"signup"}`

- The ticket may be in any state: applied, or no longer claimed. With no ticket, send `"candidateId":"..."` instead.
- `siteOrigin` is any https link on the job site; only its site address is kept.
- `kind` is `signup` for a new account and `login` (the default) for one that already existed.
- The login email is the candidate's approved one. Send `"loginEmail":"..."` only if another address was used.
- Each call adds a new saved login and never overwrites one. The reply has `versionId`, `site` and `loginEmail`.

Use the owner's default password for every new account and reset, and save it the same way.

Each successful call adds a line to the ticket's timeline. Links and passwords are never logged.

The Muse key gets the `extension:account:reset` scope from migration 229 (workflow "Add Muse account
reset"); the key itself does not change. To switch it off, remove the scope with `array_remove`.
