-- Job platform registry and per-job listing/application platform classification.
-- Migration 189 is reserved for this schema. Backfill is separate and opt-in.
CREATE TABLE IF NOT EXISTS job_platforms (
  id text PRIMARY KEY,
  label text NOT NULL,
  kind text NOT NULL,
  tier text NOT NULL,
  domains text[] NOT NULL DEFAULT '{}',
  is_fallback boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO job_platforms (id, label, kind, tier, domains, is_fallback)
SELECT item->>'key', item->>'label', item->>'kind', item->>'tier',
       ARRAY(SELECT jsonb_array_elements_text(item->'domains')),
       COALESCE(item->>'tier' = 'fallback', false)
FROM jsonb_array_elements($registry${"version":"preview-2026-12-16","rules":[{"key":"linkedin","label":"LinkedIn","kind":"board","domains":["linkedin.com"],"tier":"core"},{"key":"indeed","label":"Indeed","kind":"board","domains":["indeed.com"],"tier":"core"},{"key":"hiring_cafe","label":"Hiring Cafe","kind":"board","domains":["hiringcafe.com","hiring.cafe"],"tier":"core"},{"key":"ziprecruiter","label":"ZipRecruiter","kind":"board","domains":["ziprecruiter.com"],"tier":"core"},{"key":"women_for_hire","label":"Women for Hire","kind":"board","domains":["womenforhire.com"],"tier":"core"},{"key":"recruit_net","label":"Recruit.net","kind":"board","domains":["recruit.net"],"tier":"core"},{"key":"jobleads","label":"JobLeads","kind":"board","domains":["jobleads.com"],"tier":"core"},{"key":"learn4good","label":"Learn4Good","kind":"board","domains":["learn4good.com"],"tier":"core"},{"key":"dice","label":"Dice","kind":"board","domains":["dice.com"],"tier":"core"},{"key":"jobs_ca","label":"Jobs.ca","kind":"board","domains":["jobs.ca"],"tier":"core"},{"key":"snagajob","label":"Snagajob","kind":"board","domains":["snagajob.com"],"tier":"core"},{"key":"jobright","label":"Jobright","kind":"board","domains":["jobright.ai"],"tier":"core"},{"key":"bebee","label":"beBee","kind":"board","domains":["bebee.com"],"tier":"core"},{"key":"clearancejobs","label":"ClearanceJobs","kind":"board","domains":["clearancejobs.com"],"tier":"core"},{"key":"adzuna","label":"Adzuna","kind":"board","domains":["adzuna.com"],"tier":"core"},{"key":"simplyhired","label":"SimplyHired","kind":"board","domains":["simplyhired.com"],"tier":"core"},{"key":"monster","label":"Monster","kind":"board","domains":["monster.com"],"tier":"core"},{"key":"glassdoor","label":"Glassdoor","kind":"board","domains":["glassdoor.com"],"tier":"core"},{"key":"actalent","label":"Actalent","kind":"agency","domains":["actalentservices.com"],"tier":"core"},{"key":"workday","label":"Workday","kind":"ats","domains":["myworkdayjobs.com"],"tier":"core"},{"key":"greenhouse","label":"Greenhouse","kind":"ats","domains":["greenhouse.io"],"tier":"core"},{"key":"smartrecruiters","label":"SmartRecruiters","kind":"ats","domains":["smartrecruiters.com"],"tier":"core"},{"key":"paycom","label":"Paycom","kind":"ats","domains":["paycomonline.net"],"tier":"core"},{"key":"paylocity","label":"Paylocity","kind":"ats","domains":["recruiting.paylocity.com"],"tier":"core"},{"key":"adp","label":"ADP Workforce Now","kind":"ats","domains":["workforcenow.adp.com"],"tier":"core"},{"key":"lever","label":"Lever","kind":"ats","domains":["jobs.lever.co","jobs.eu.lever.co"],"tier":"core"},{"key":"ukg","label":"UKG / UltiPro","kind":"ats","domains":["ultipro.com","rec.pro.ukg.net"],"tier":"core"},{"key":"ashby","label":"Ashby","kind":"ats","domains":["jobs.ashbyhq.com"],"tier":"core"},{"key":"oracle","label":"Oracle Recruiting Cloud","kind":"ats","domains":["oraclecloud.com"],"tier":"core"},{"key":"dayforce","label":"Dayforce","kind":"ats","domains":["dayforcehcm.com"],"tier":"core"},{"key":"jazzhr","label":"JazzHR / ApplyToJob","kind":"ats","domains":["applytojob.com"],"tier":"core"},{"key":"applicantpro","label":"ApplicantPro","kind":"ats","domains":["applicantpro.com"],"tier":"core"},{"key":"isolved_hire","label":"isolved Hire","kind":"ats","domains":["isolvedhire.com"],"tier":"core"},{"key":"betterteam","label":"Betterteam","kind":"ats","domains":["betterteam.com"],"tier":"core"},{"key":"breezy_hr","label":"Breezy HR","kind":"ats","domains":["breezy.hr"],"tier":"core"},{"key":"rippling","label":"Rippling","kind":"ats","domains":["ats.rippling.com"],"tier":"core"},{"key":"pinpoint","label":"Pinpoint","kind":"ats","domains":["pinpointhq.com"],"tier":"core"},{"key":"trakstar","label":"Trakstar Hire","kind":"ats","domains":["hire.trakstar.com"],"tier":"core"},{"key":"cornerstone","label":"Cornerstone","kind":"ats","domains":["csod.com"],"tier":"core"},{"key":"jobvite","label":"Jobvite","kind":"ats","domains":["jobs.jobvite.com"],"tier":"core"},{"key":"icims","label":"iCIMS","kind":"ats","domains":["icims.com"],"tier":"extended"},{"key":"personio","label":"Personio","kind":"ats","domains":["jobs.personio.de","jobs.personio.com"],"tier":"extended"},{"key":"bamboohr","label":"BambooHR","kind":"ats","domains":["bamboohr.com"],"tier":"extended"},{"key":"zoho_recruit","label":"Zoho Recruit","kind":"ats","domains":["zohorecruit.com"],"tier":"extended"},{"key":"eightfold","label":"Eightfold","kind":"ats","domains":["eightfold.ai"],"tier":"extended"},{"key":"avature","label":"Avature","kind":"ats","domains":["avature.net"],"tier":"extended"},{"key":"applicantstack","label":"ApplicantStack","kind":"ats","domains":["applicantstack.com"],"tier":"extended"},{"key":"loxo","label":"Loxo","kind":"ats","domains":["loxo.co"],"tier":"extended"},{"key":"workable","label":"Workable","kind":"ats","domains":["apply.workable.com"],"tier":"extended"},{"key":"talentreef","label":"TalentReef","kind":"ats","domains":["talentreef.com"],"tier":"extended"},{"key":"recruitee","label":"Recruitee","kind":"ats","domains":["recruitee.com"],"tier":"extended"},{"key":"teamtailor","label":"Teamtailor","kind":"ats","domains":["teamtailor.com"],"tier":"extended"},{"key":"broadstaff","label":"Broadstaff","kind":"agency","domains":["broadstaffglobal.com"],"tier":"extended"},{"key":"lensa","label":"Lensa","kind":"board","domains":["lensa.com"],"tier":"extended"},{"key":"wayup","label":"WayUp","kind":"board","domains":["wayup.com"],"tier":"extended"},{"key":"trabajo","label":"Trabajo.org","kind":"board","domains":["trabajo.org"],"tier":"extended"},{"key":"built_in","label":"Built In","kind":"board","domains":["builtin.com"],"tier":"extended"},{"key":"talent_com","label":"Talent.com","kind":"board","domains":["talent.com"],"tier":"extended"},{"key":"jooble","label":"Jooble","kind":"board","domains":["jooble.org"],"tier":"extended"},{"key":"jobera","label":"Jobera","kind":"board","domains":["jobera.com"],"tier":"extended"},{"key":"ladders","label":"Ladders","kind":"board","domains":["theladders.com"],"tier":"extended"},{"key":"remotive","label":"Remotive","kind":"board","domains":["remotive.com"],"tier":"extended"},{"key":"energy_jobline","label":"Energy Jobline","kind":"board","domains":["energyjobline.com"],"tier":"extended"},{"key":"craigslist","label":"Craigslist","kind":"board","domains":["craigslist.org"],"tier":"extended"},{"key":"handshake","label":"Handshake","kind":"board","domains":["joinhandshake.com"],"tier":"extended"},{"key":"governmentjobs","label":"GovernmentJobs","kind":"board","domains":["governmentjobs.com"],"tier":"extended"},{"key":"canada_job_bank","label":"Canada Job Bank","kind":"board","domains":["jobbank.gc.ca"],"tier":"extended"},{"key":"remotehunter","label":"RemoteHunter","kind":"board","domains":["remotehunter.com"],"tier":"extended"},{"key":"cadjobs","label":"CADJobs","kind":"board","domains":["cadjobs.com"],"tier":"extended"},{"key":"vaia","label":"Vaia","kind":"board","domains":["talents.vaia.com"],"tier":"extended"},{"key":"haystack","label":"Haystack","kind":"board","domains":["haystackapp.io"],"tier":"extended"},{"key":"simply_jobs","label":"Simplify Jobs","kind":"board","domains":["simplify.jobs"],"tier":"extended"},{"key":"jobmesh","label":"JobMesh","kind":"board","domains":["jobmesh.io"],"tier":"extended"},{"domains":[],"tier":"fallback","label":"Unclassified site","key":"unclassified_site","kind":"fallback"},{"domains":[],"tier":"fallback","label":"No URL","key":"no_url","kind":"fallback"},{"domains":[],"tier":"fallback","label":"Invalid URL","key":"invalid_url","kind":"fallback"},{"domains":[],"tier":"fallback","label":"Non-job link","key":"non_job_link","kind":"fallback"},{"domains":[],"tier":"fallback","label":"Internal interview","key":"internal_interview","kind":"internal"},{"domains":[],"tier":"fallback","label":"Internal QA","key":"internal_qa","kind":"internal"}]}
$registry$::jsonb->'rules') AS item
ON CONFLICT (id) DO UPDATE SET
  label = EXCLUDED.label,
  kind = EXCLUDED.kind,
  tier = EXCLUDED.tier,
  domains = EXCLUDED.domains,
  is_fallback = EXCLUDED.is_fallback;

ALTER TABLE jobs
  ADD COLUMN IF NOT EXISTS listing_platform_id text REFERENCES job_platforms(id),
  ADD COLUMN IF NOT EXISTS application_platform_id text REFERENCES job_platforms(id),
  ADD COLUMN IF NOT EXISTS listing_platform_source text,
  ADD COLUMN IF NOT EXISTS listing_platform_status text,
  ADD COLUMN IF NOT EXISTS listing_platform_evidence jsonb,
  ADD COLUMN IF NOT EXISTS application_platform_evidence jsonb,
  ADD COLUMN IF NOT EXISTS application_platform_status text,
  ADD COLUMN IF NOT EXISTS platform_override_audit jsonb NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE jobs DROP CONSTRAINT IF EXISTS jobs_listing_platform_source_check;
ALTER TABLE jobs ADD CONSTRAINT jobs_listing_platform_source_check
  CHECK (listing_platform_source IS NULL OR listing_platform_source IN ('classified','manual_override','fallback'));
ALTER TABLE jobs DROP CONSTRAINT IF EXISTS jobs_listing_platform_status_check;
ALTER TABLE jobs ADD CONSTRAINT jobs_listing_platform_status_check
  CHECK (listing_platform_status IS NULL OR listing_platform_status IN ('known','unknown','review','fallback'));
ALTER TABLE jobs DROP CONSTRAINT IF EXISTS jobs_application_platform_status_check;
ALTER TABLE jobs ADD CONSTRAINT jobs_application_platform_status_check
  CHECK (application_platform_status IS NULL OR application_platform_status IN ('hint','posting_host_only','unclassified','none'));

CREATE INDEX IF NOT EXISTS idx_jobs_listing_platform_id ON jobs(listing_platform_id);
CREATE INDEX IF NOT EXISTS idx_jobs_application_platform_id ON jobs(application_platform_id);

-- Database-side guard keeps direct SQL write paths (imports, CTE approvals,
-- legacy routes) aligned with the application classifier.
CREATE OR REPLACE FUNCTION job_platform_host(url_value text)
RETURNS text LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE authority text;
DECLARE host_part text;
DECLARE port_part text;
BEGIN
  IF url_value IS NULL OR btrim(url_value) = '' THEN RETURN NULL; END IF;
  authority := substring(btrim(url_value) from '(?i)^https?://([^/?#]+)');
  IF authority IS NULL OR authority = '' OR position('@' in authority) > 0 THEN RETURN NULL; END IF;
  IF authority ~ ':' THEN
    IF authority !~ '^[A-Za-z0-9.-]+:[0-9]{1,5}$' THEN RETURN NULL; END IF;
    host_part := split_part(authority, ':', 1);
    port_part := split_part(authority, ':', 2);
    IF port_part::integer < 1 OR port_part::integer > 65535 THEN RETURN NULL; END IF;
  ELSE
    IF authority !~ '^[A-Za-z0-9.-]+$' THEN RETURN NULL; END IF;
    host_part := authority;
  END IF;
  host_part := regexp_replace(lower(host_part), '^www\.', '');
  IF host_part LIKE '.%' OR host_part LIKE '%.' OR host_part LIKE '%..%' THEN RETURN NULL; END IF;
  RETURN host_part;
END;
$$;

CREATE OR REPLACE FUNCTION job_platform_match_host(host_value text)
RETURNS text LANGUAGE sql STABLE AS $$
  SELECT p.id
  FROM job_platforms p
  CROSS JOIN LATERAL unnest(p.domains) AS domain
  WHERE host_value = domain OR host_value LIKE '%.' || domain
  ORDER BY length(domain) DESC
  LIMIT 1
$$;

CREATE OR REPLACE FUNCTION job_platform_match_domain(host_value text)
RETURNS text LANGUAGE sql STABLE AS $$
  SELECT domain
  FROM job_platforms p
  CROSS JOIN LATERAL unnest(p.domains) AS domain
  WHERE host_value = domain OR host_value LIKE '%.' || domain
  ORDER BY length(domain) DESC
  LIMIT 1
$$;

CREATE OR REPLACE FUNCTION job_platform_match_tag(tag_value text)
RETURNS text LANGUAGE plpgsql STABLE AS $$
DECLARE normalized text;
DECLARE matched text;
BEGIN
  normalized := trim(both '_' from regexp_replace(lower(coalesce(tag_value, '')), '[^a-z0-9]+', '_', 'g'));
  IF normalized = '' THEN RETURN NULL; END IF;
  IF normalized = 'actalentservices' THEN RETURN 'actalent'; END IF;
  IF normalized = 'broadstaffglobal' THEN RETURN 'broadstaff'; END IF;
  IF normalized = 'hiringcafe' THEN RETURN 'hiring_cafe'; END IF;
  SELECT id INTO matched FROM job_platforms
  WHERE id = normalized OR trim(both '_' from regexp_replace(lower(label), '[^a-z0-9]+', '_', 'g')) = normalized
  LIMIT 1;
  RETURN matched;
END;
$$;

CREATE OR REPLACE FUNCTION classify_job_listing_platform(source_url_value text, apply_url_value text, source_tag_value text)
RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE listing_host text;
DECLARE apply_host text;
DECLARE matched text;
DECLARE tag_id text;
DECLARE normalized_tag text;
BEGIN
  normalized_tag := trim(both '_' from regexp_replace(lower(coalesce(source_tag_value, '')), '[^a-z0-9]+', '_', 'g'));
  tag_id := job_platform_match_tag(source_tag_value);
  IF tag_id IN ('unclassified_site','no_url','invalid_url','non_job_link','internal_interview','internal_qa') THEN
    RETURN jsonb_build_object('id',tag_id,'source','fallback','status','fallback',
      'evidence',jsonb_build_object('classifier_version','job-platform-v1','basis','fallback','listing_tag',normalized_tag,'reason',tag_id));
  END IF;

  IF source_url_value IS NOT NULL AND btrim(source_url_value) <> '' THEN
    listing_host := job_platform_host(source_url_value);
    IF listing_host IS NULL THEN
      RETURN jsonb_build_object('id','invalid_url','source','fallback','status','fallback',
        'evidence',jsonb_build_object('classifier_version','job-platform-v1','basis','fallback','reason','invalid_url'));
    END IF;
    IF listing_host ~ '(^|\.)(calendar\.google\.com|meet\.google\.com|zoom\.us|teams\.microsoft\.com|calendly\.com|mailto\.com)$' THEN
      RETURN jsonb_build_object('id','non_job_link','source','fallback','status','fallback',
        'evidence',jsonb_build_object('classifier_version','job-platform-v1','basis','fallback','host',listing_host,'reason','non_job_link'));
    END IF;
    matched := job_platform_match_host(listing_host);
    IF matched IS NOT NULL THEN
      RETURN jsonb_build_object('id',job_platform_match_host(listing_host),'source','classified','status','known',
        'evidence',jsonb_build_object('classifier_version','job-platform-v1','basis','url_domain','host',listing_host,'matched_domain',job_platform_match_domain(listing_host)));
    END IF;
  END IF;

  IF tag_id IS NOT NULL AND tag_id NOT IN ('unclassified_site','no_url','invalid_url','non_job_link','internal_interview','internal_qa') THEN
    RETURN jsonb_build_object('id',tag_id,'source','classified','status','known',
      'evidence',jsonb_build_object('classifier_version','job-platform-v1','basis','listing_tag','listing_tag',normalized_tag));
  END IF;
  IF normalized_tag LIKE '%interview%' THEN
    RETURN jsonb_build_object('id','internal_interview','source','fallback','status','fallback',
      'evidence',jsonb_build_object('classifier_version','job-platform-v1','basis','fallback','listing_tag',normalized_tag,'reason','internal_interview'));
  END IF;
  IF normalized_tag ~ '(^|_)qa($|_)' OR lower(coalesce(source_tag_value,'')) LIKE '%quality assurance%' THEN
    RETURN jsonb_build_object('id','internal_qa','source','fallback','status','fallback',
      'evidence',jsonb_build_object('classifier_version','job-platform-v1','basis','fallback','listing_tag',normalized_tag,'reason','internal_qa'));
  END IF;
  IF apply_url_value IS NOT NULL AND btrim(apply_url_value) <> '' THEN
    apply_host := job_platform_host(apply_url_value);
    IF apply_host IS NULL THEN
      RETURN jsonb_build_object('id','invalid_url','source','fallback','status','fallback',
        'evidence',jsonb_build_object('classifier_version','job-platform-v1','basis','fallback','reason','invalid_url'));
    END IF;
    IF apply_host ~ '(^|\.)(calendar\.google\.com|meet\.google\.com|zoom\.us|teams\.microsoft\.com|calendly\.com|mailto\.com)$' THEN
      RETURN jsonb_build_object('id','non_job_link','source','fallback','status','fallback',
        'evidence',jsonb_build_object('classifier_version','job-platform-v1','basis','fallback','host',apply_host,'reason','non_job_link'));
    END IF;
    matched := job_platform_match_host(apply_host);
    IF matched IS NOT NULL THEN
      RETURN jsonb_build_object('id',matched,'source','classified','status','known',
        'evidence',jsonb_build_object('classifier_version','job-platform-v1','basis','apply_url_host','host',apply_host,'matched_domain',job_platform_match_domain(apply_host)));
    END IF;
    RETURN jsonb_build_object('id','unclassified_site','source','fallback','status','review',
      'evidence',jsonb_build_object('classifier_version','job-platform-v1','basis','fallback','host',apply_host,'reason','unclassified_site'));
  END IF;
  IF source_url_value IS NULL OR btrim(source_url_value) = '' THEN
    RETURN jsonb_build_object('id','no_url','source','fallback','status','fallback',
      'evidence',jsonb_build_object('classifier_version','job-platform-v1','basis','fallback','reason','no_url'));
  END IF;
  RETURN jsonb_build_object('id','unclassified_site','source','fallback','status','review',
    'evidence',jsonb_build_object('classifier_version','job-platform-v1','basis','fallback','host',listing_host,'reason','unclassified_site'));
END;
$$;

CREATE OR REPLACE FUNCTION classify_job_platform_fields(source_url_value text, apply_url_value text, source_tag_value text)
RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE listing jsonb;
DECLARE app_host text;
DECLARE source_host text;
DECLARE app_platform text;
DECLARE app_status text;
DECLARE app_evidence jsonb;
BEGIN
  listing := classify_job_listing_platform(source_url_value, apply_url_value, source_tag_value);
  IF apply_url_value IS NOT NULL AND btrim(apply_url_value) <> '' THEN
    app_host := job_platform_host(apply_url_value);
    IF app_host IS NULL THEN
      app_platform := NULL;
      app_status := 'unclassified';
      app_evidence := jsonb_build_object('classifier_version','job-platform-v1','basis','fallback','reason','invalid_application_url');
    ELSIF app_host ~ '(^|\.)(calendar\.google\.com|meet\.google\.com|zoom\.us|teams\.microsoft\.com|calendly\.com|mailto\.com)$' THEN
      app_platform := NULL;
      app_status := 'unclassified';
      app_evidence := jsonb_build_object('classifier_version','job-platform-v1','basis','fallback','host',app_host,'reason','non_job_link');
    ELSE
      app_platform := job_platform_match_host(app_host);
      IF app_platform IS NULL THEN
        app_status := 'unclassified';
        app_evidence := jsonb_build_object('classifier_version','job-platform-v1','basis','fallback','host',app_host,'reason','unclassified_application_site');
      ELSE
        app_status := 'hint';
        app_evidence := jsonb_build_object('classifier_version','job-platform-v1','basis','url_domain','host',app_host,'matched_domain',job_platform_match_domain(app_host));
      END IF;
    END IF;
  ELSE
    source_host := job_platform_host(source_url_value);
    app_platform := CASE WHEN source_host IS NOT NULL THEN job_platform_match_host(source_host) ELSE NULL END;
    IF app_platform IS NULL THEN
      app_status := 'none';
      app_evidence := NULL;
    ELSE
      app_status := 'posting_host_only';
      app_evidence := jsonb_build_object('classifier_version','job-platform-v1','basis','posting_host_only','host',source_host,'matched_domain',job_platform_match_domain(source_host));
    END IF;
  END IF;
  RETURN jsonb_build_object(
    'listing_platform_id',listing->>'id',
    'listing_platform_source',listing->>'source',
    'listing_platform_status',listing->>'status',
    'listing_platform_evidence',listing->'evidence',
    'application_platform_id',app_platform,
    'application_platform_status',app_status,
    'application_platform_evidence',app_evidence
  );
END;
$$;

CREATE OR REPLACE FUNCTION apply_job_platform_classification()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE listing jsonb;
DECLARE platform_fields jsonb;
DECLARE app_host text;
DECLARE app_platform text;
DECLARE source_host text;
DECLARE audit_entry jsonb;
BEGIN
  IF TG_OP = 'INSERT' OR NEW.source_url IS DISTINCT FROM OLD.source_url OR NEW.apply_url IS DISTINCT FROM OLD.apply_url OR NEW.source IS DISTINCT FROM OLD.source THEN
    platform_fields := classify_job_platform_fields(NEW.source_url, NEW.apply_url, NEW.source);
    IF TG_OP = 'INSERT' OR OLD.listing_platform_source IS DISTINCT FROM 'manual_override' THEN
      NEW.listing_platform_id := platform_fields->>'listing_platform_id';
      NEW.listing_platform_source := platform_fields->>'listing_platform_source';
      NEW.listing_platform_status := platform_fields->>'listing_platform_status';
      NEW.listing_platform_evidence := platform_fields->'listing_platform_evidence';
    END IF;
    NEW.application_platform_id := platform_fields->>'application_platform_id';
    NEW.application_platform_status := platform_fields->>'application_platform_status';
    NEW.application_platform_evidence := platform_fields->'application_platform_evidence';
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.listing_platform_source = 'manual_override' AND
     (NEW.listing_platform_id IS DISTINCT FROM OLD.listing_platform_id OR OLD.listing_platform_source IS DISTINCT FROM 'manual_override') AND
     NEW.platform_override_audit IS NOT DISTINCT FROM OLD.platform_override_audit THEN
    audit_entry := jsonb_build_array(jsonb_build_object('changed_at',now(),'previous_platform_id',OLD.listing_platform_id,
      'platform_id',NEW.listing_platform_id,'previous_source',OLD.listing_platform_source,'source','manual_override','actor_id',NULL));
    NEW.platform_override_audit := COALESCE(OLD.platform_override_audit,'[]'::jsonb) || audit_entry;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS jobs_apply_platform_classification ON jobs;
CREATE TRIGGER jobs_apply_platform_classification
BEFORE INSERT OR UPDATE ON jobs
FOR EACH ROW EXECUTE FUNCTION apply_job_platform_classification();
