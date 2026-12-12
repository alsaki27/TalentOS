export const pruneEmployerCredentialHistorySql = `
  WITH ranked AS (
    SELECT id, state,
      row_number() OVER (PARTITION BY (state = 'confirmed')
        ORDER BY CASE WHEN state='confirmed' THEN confirmed_at ELSE created_at END DESC NULLS LAST, id DESC) AS state_rank
    FROM candidate_employer_credential_versions
    WHERE candidate_id=$1::uuid AND portal_origin=$2
  )
  DELETE FROM candidate_employer_credential_versions v
  USING ranked r
  WHERE v.id=r.id AND (
    (r.state='confirmed' AND r.state_rank>1) OR
    (r.state<>'confirmed' AND r.state_rank>2)
  )`;
