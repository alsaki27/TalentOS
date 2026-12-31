-- Names the CRM in AI usage history. ai_usage_events only accepts registered
-- automations, so until this runs the CRM's calls work but are not logged.
-- It needs no routes: src/server/services/crmAiGateway.ts picks the account.
INSERT INTO ai_automations (id,label,description,group_label,is_active)
VALUES ('crm_ai_gateway','CRM - shared OpenCode accounts',
  'AI calls from the Skarion CRM, answered by whichever OpenCode account has the most allowance left.',
  'CRM',true)
ON CONFLICT (id) DO NOTHING;
