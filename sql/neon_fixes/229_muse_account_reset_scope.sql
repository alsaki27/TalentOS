-- Lets the Muse agent key use the password reset endpoint. The key itself does not change.
-- Safe to run again. Undo with array_remove(scopes, 'extension:account:reset').
UPDATE extension_api_keys SET scopes = array_append(scopes, 'extension:account:reset')
 WHERE label = 'Muse agent (approved résumé download)' AND revoked_at IS NULL
   AND NOT 'extension:account:reset' = ANY(scopes);
