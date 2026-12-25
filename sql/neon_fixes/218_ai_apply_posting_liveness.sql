-- Closed-posting check. No model, route or agent setting: it only asks the job
-- board's public API whether a posting is still listed. Set is_active to false
-- to stop the checks and release every ticket they are holding.
INSERT INTO ai_automations (id,label,description,group_label,is_active)
VALUES ('ai_apply_posting_liveness','AI Apply - Closed posting check',
  'Asks Greenhouse, Lever and Ashby whether a waiting ticket''s posting is still listed. A posting that is gone is held from workers until an AE confirms or overrules it. Uses no model and sends no candidate data.',
  'AI Apply Agents',true)
ON CONFLICT (id) DO NOTHING;
