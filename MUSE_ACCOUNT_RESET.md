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

Each successful call adds a line to the ticket's timeline. Links and passwords are never logged.

The Muse key gets the `extension:account:reset` scope from migration 229 (workflow "Add Muse account
reset"); the key itself does not change. To switch it off, remove the scope with `array_remove`.
