export const APPLICATION_QUEUE_TICKET_SOURCE_SQL = "COALESCE(a.source_type, '') <> 'custom_interview'";
export const APPLICATION_QUEUE_LIFECYCLE_SQL = "COALESCE(a.application_stage, CASE WHEN a.status = 'replied' THEN 'screening' ELSE a.status::text END)";

// Keep unresolved lifecycle states such as screening, interview and offer in the default queue.
export const APPLICATION_QUEUE_EXCLUDED_STAGES = ["applied", "rejected", "withdrawn"];
