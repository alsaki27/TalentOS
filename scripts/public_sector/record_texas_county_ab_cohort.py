"""Record Texas AB-cohort county careers discovery; no career/job pages fetched."""
from __future__ import annotations
import csv
from pathlib import Path

ROOT=Path(__file__).resolve().parents[2]
DATA=ROOT/'data/public-sector'
DATE='2026-11-05'
COUNTIES={
 '194119':{
  'name':'COUNTY OF MILLS','site':'https://www.millscountytx.gov/','career':'https://www.millscountytx.gov/page/jobs.openings',
  'evidence':'https://www.millscountytx.gov/; https://www.millscountytx.gov/page/jobs.openings',
  'authority':'Mills County government; the Job Openings index separates the Sheriff application channel. Verify shared judicial/probation roles by employing authority; exclude Texas A&M AgriLife, cities, and separate districts.',
  'review':'Official County homepage links Job Openings. The County route provides an employment application and separates Sheriff applicants; some indexed material has inconsistent employer/application references, so verify posting parentage.',
  'career_status':'official_county_jobs_index_separate_sheriff_channel_mixed_posting_parentage_robots_404',
  'vendor':'Official Mills County Job Openings page','board':'https://www.millscountytx.gov/page/jobs.openings','type':'official_county_jobs_page_mixed_office_and_sheriff_channels',
  'robots':'404_html','snapshot':'tx_county_mills_county_current_robots_2026-11-05.txt','robots_note':'Mills County robots.txt returned HTTP 404 HTML; no rules inferred.',
  'terms':'terms_not_reviewed_access_authorization_and_posting_parentage_unresolved',
  'coverage':'Official County Job Openings route identified; separate Sheriff channel and mixed/shared-role listings need employer validation. Robots returned HTTP 404 HTML. Terms/access unresolved. No career or job page fetched.',
  'note':'Official Mills County homepage and indexed Job Openings page identify millscountytx.gov as the current County site and employment route, correcting the old Census candidate. The page separates Sheriff applications from general County applications. Search-indexed listings include a shared juvenile-probation item with an inconsistent Brown County application reference; do not assign it to Mills County without employer confirmation. Exclude cities, schools, Texas A&M AgriLife, and separate districts. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'source_url':'https://www.millscountytx.gov/page/jobs.openings'},
 '175924':{
  'name':'COUNTY OF MITCHELL','site':'https://www.co.mitchell.tx.us/','career':'',
  'evidence':'https://www.co.mitchell.tx.us/',
  'authority':'Mitchell County government. Do not treat Mitchell County Hospital District as County government; verify any County-hosted listing by hiring authority.',
  'review':'Official County homepage has a Job Openings link, but the destination is unresolved in search-index evidence; no career URL is counted.',
  'career_status':'official_county_homepage_job_openings_destination_unresolved_robots_404',
  'vendor':'County homepage Job Openings link; destination unresolved','board':'https://www.co.mitchell.tx.us/','type':'official_county_homepage_job_openings_link_destination_unresolved',
  'robots':'404_html','snapshot':'tx_county_mitchell_county_current_robots_2026-11-05.txt','robots_note':'Mitchell County robots.txt returned HTTP 404 HTML; no rules inferred.',
  'terms':'terms_not_reviewed_career_destination_and_access_authorization_unresolved',
  'coverage':'Official County site verified; homepage has Job Openings link but its destination is unresolved. County careers URL not counted. Robots returned HTTP 404 HTML. Terms/access unresolved. No career or job page fetched.',
  'note':'Official Mitchell County homepage on co.mitchell.tx.us is first-party evidence for the current County site and displays a Job Openings link, but the destination is unresolved in search-index evidence. No career URL is counted. Mitchell County Hospital District is a separate employer and its career route is excluded. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'source_url':'https://www.co.mitchell.tx.us/'},
 '175925':{
  'name':'COUNTY OF MONTAGUE','site':'https://www.co.montague.tx.us/','career':'https://www.co.montague.tx.us/page/montague.Jobs.Openings',
  'evidence':'https://www.co.montague.tx.us/; https://www.co.montague.tx.us/page/montague.Jobs.Openings',
  'authority':'Montague County government; the indexed County Jobs page includes a 97th Judicial District Attorney office channel. Verify the shared district office hiring authority; exclude City of Bowie, school districts, appraisal district, and separate authorities.',
  'review':'Official County Jobs page describes County applications and lists a District Attorney office role; employer parentage and current vacancy status require posting-level review.',
  'career_status':'official_county_jobs_page_shared_district_attorney_channel_freshness_unconfirmed_robots_404',
  'vendor':'Official Montague County Jobs page','board':'https://www.co.montague.tx.us/page/montague.Jobs.Openings','type':'official_county_jobs_page_district_attorney_channel',
  'robots':'404_html','snapshot':'tx_county_montague_county_current_robots_2026-11-05.txt','robots_note':'Montague County robots.txt returned HTTP 404 HTML; no rules inferred.',
  'terms':'terms_not_reviewed_employer_parentage_access_authorization_and_vacancy_freshness_unresolved',
  'coverage':'Official County Jobs route identified. Indexed page includes a shared District Attorney office lead; authority and current vacancy status need verification. Robots returned HTTP 404 HTML. Terms/access unresolved. No career or job page fetched.',
  'note':'Official Montague County homepage and Jobs Openings page identify co.montague.tx.us as the current County site and career route, correcting the older candidate host. The indexed page describes applications through the County Treasurer and contains a 97th Judicial District Attorney office posting; confirm the shared district office employer before assigning a role to the County. Preserve City, school, appraisal, and other district boundaries. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'source_url':'https://www.co.montague.tx.us/page/montague.Jobs.Openings'},
 '135059':{
  'name':'COUNTY OF MONTGOMERY','site':'https://www.mctx.org/','career':'https://mctxsheriff.applicantstack.com/x/openings',
  'evidence':'https://www.mctx.org/; https://mocosheriff.com/dyncat.cfm?catid=1838; https://mctxsheriff.applicantstack.com/x/openings',
  'authority':'Montgomery County government; the indexed ApplicantStack route is Sheriff-only. County-wide HR hiring route remains unresolved. Exclude City of Montgomery, hospital district, school districts, and special districts.',
  'review':'Official County policy/search-index evidence says County openings are posted on the County site; exact current HR index is unresolved. A separate Sheriff recruitment page links to ApplicantStack openings. The County host robots disallows all wildcard paths; ApplicantStack robots does not disallow /x/openings and specifies five seconds. Terms and authorization unresolved.',
  'career_status':'official_sheriff_applicantstack_route_countywide_hr_destination_unresolved_county_robots_disallow_all_vendor_robots_5s',
  'vendor':'Montgomery County Sheriff recruitment; ApplicantStack tenant','board':'https://mctxsheriff.applicantstack.com/x/openings','type':'official_county_sheriff_applicantstack_jobs_route',
  'robots':'200_county_wildcard_disallow_all_applicantstack_200_5s_sheriff_site_403','snapshot':'tx_county_montgomery_county_current_robots_2026-11-05.txt; tx_county_montgomery_sheriff_applicantstack_robots_2026-11-05.txt; tx_county_montgomery_sheriff_site_robots_2026-11-05.txt',
  'robots_note':'Montgomery County robots HTTP 200 disallows all paths for User-agent: *. ApplicantStack robots HTTP 200 disallows selected administrative paths, not /x/openings, and specifies Crawl-delay: 5. The Sheriff recruiting host robots request returned HTTP 403 Cloudflare HTML. No County or job page was requested; provider terms remain unreviewed.',
  'terms':'terms_not_reviewed_county_host_disallowed_provider_authorization_unresolved_countywide_route_unresolved',
  'coverage':'A separate Sheriff ApplicantStack route is identified from indexed Sheriff recruitment evidence; countywide HR destination remains unresolved. County-site wildcard robots disallows all paths. ApplicantStack robots leaves /x/openings unlisted and specifies a five-second delay; provider terms and authorization unresolved. Sheriff-site robots returned HTTP 403. No career or job page fetched.',
  'note':'Official Montgomery County materials identify mctx.org and its HR employment process, but the exact current County-wide jobs index remains unresolved; older County open-positions API coverage was stale and is not treated as current feed coverage. An indexed Sheriff recruitment page links to a separate ApplicantStack opening route, which is recorded as Sheriff-only. Exclude City of Montgomery, the hospital district, schools, and special districts. County robots.txt is parseable HTTP 200 and disallows all paths for User-agent: *. ApplicantStack robots HTTP 200 disallows selected paths, leaves /x/openings unlisted, and specifies Crawl-delay: 5; the recruiting-site robots endpoint returned HTTP 403 Cloudflare HTML. Terms/access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'source_url':'https://mctxsheriff.applicantstack.com/x/openings'},
}

def read(path):
 with path.open(encoding='utf-8-sig',newline='') as f:
  r=csv.DictReader(f); return list(r.fieldnames or []),list(r)
def write(path,fields,rows):
 tmp=path.with_suffix(path.suffix+'.tmp')
 with tmp.open('w',encoding='utf-8-sig',newline='') as f:
  w=csv.DictWriter(f,fieldnames=fields,lineterminator='\n'); w.writeheader(); w.writerows(rows)
 try: tmp.replace(path)
 except PermissionError:
  with tmp.open('rb') as source,path.open('wb') as target:
   while chunk:=source.read(1024*1024): target.write(chunk)
  tmp.unlink()
def main():
 path=DATA/'public_employer_discovery_queue_2026.csv'; fields,rows=read(path)
 for cid,c in COUNTIES.items():
  found=[r for r in rows if r['census_unit_id'].strip()==cid]
  if len(found)!=1: raise ValueError(f"Expected one row for {c['name']}; got {len(found)}")
  found[0].update({'official_homepage_candidate':c['site'],'homepage_candidate_status':'first_party_county_government_site_confirmed','employer_status':'county_government_identified','hiring_authority_status':c['authority'],'official_careers_url':c['career'],'career_url_status':c['review'],'board_vendor':c['vendor'],'board_tenant':c['board'],'board_status':c['career_status'],'crawl_rules_status':c['robots_note'],'terms_status':c['terms'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','payload_evidence_status':'no_job_payload_observed','schedule_viability_status':'not_assessed_no_feed_test','discovery_note':c['note']})
 write(path,fields,rows)
 path=DATA/'public_employer_site_verification_ledger.csv'; fields,rows=read(path); by_id={r['census_unit_id'].strip():r for r in rows}
 for cid,c in COUNTIES.items():
  row={k:'' for k in fields}; row.update({'verification_id':f'TX-COUNTY-ABCOHORT-{cid}','census_unit_id':cid,'state':'TX','entity_name_as_listed':c['name'],'homepage_url':c['site'],'homepage_evidence_urls':c['evidence'],'homepage_verification_status':'first_party_county_government_site_confirmed','employer_status':'county_government_identified','hiring_authority_status':c['authority'],'official_careers_url':c['career'],'career_reviewed_page_urls':c['career'],'career_verification_status':c['review'],'board_vendor':c['vendor'],'board_tenant':c['board'],'board_status':c['career_status'],'robots_url':c['site'].rstrip('/')+'/robots.txt','robots_http_status':c['robots'],'robots_snapshot':c['snapshot'],'crawl_rules_status':c['robots_note'],'terms_url':'','terms_status':c['terms'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','payload_evidence_status':'no_job_payload_observed','schedule_viability_status':'not_assessed_no_feed_test','verified_on_utc_date':DATE,'evidence_note':c['note']}); by_id[cid]=row
 write(path,fields,list(by_id.values()))
 sp=DATA/'public_sector_source_registry.csv'; sf,sources=read(sp); sb={r['source_id']:r for r in sources}
 tp=DATA/'public_sector_board_test_ledger.csv'; tf,tests=read(tp); tb={r['test_id']:r for r in tests}
 for n,(cid,c) in enumerate(COUNTIES.items()):
  sid='tx_'+c['name'][10:].lower().replace(' ','_')+'_county_career_discovery'; tid=f'PSJ-{341+n:04d}'
  src={k:'' for k in sf}; src.update({'source_id':sid,'scope':'texas_county_government_jobs','source_type':c['type'],'official_source_url':c['source_url'],'source_vintage':'Official search-index evidence and robots-only review 2026-11-05; destination pages not fetched','source_key_or_identifier':f'census-gul-2026:general_purpose_government:{cid}','coverage_and_use':c['coverage'],'official_employer':c['authority'],'official_career_url':c['career'],'vendor_or_tenant':c['vendor'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','parse_status':'search_index_only_robots_reviewed_no_page_or_feed_parse','payload_evidence_status':'no_job_payload_requested_or_retained','crawl_rules_status':c['robots_note'],'schedule_viability_status':'not_assessed_no_feed_test','board_verification_status':c['career_status'],'provenance_or_caveat':c['note']}); sb[sid]=src
  test={k:'' for k in tf}; test.update({'test_id':tid,'test_date':DATE,'source_id':sid,'official_employer':c['authority'],'official_career_url':c['career'],'board_source_or_api_url':c['board'],'vendor':c['vendor'],'fetch_method':'official search-index review and robots.txt endpoints only; no career or job page requested','fetch_result':'robots_only_no_career_or_job_page_fetched','parse_result':'not_fetched_no_parse','job_payload_evidence':'no job payload requested or retained','crawl_rules_and_terms_review':c['robots_note']+' Terms and access authorization unresolved.','schedule_viability':'not_tested','board_verification_status':c['career_status'],'limits_or_next_action':'Resolve terms and access authorization; verify exact County route, current vacancy status, and role-level employer parentage before any page request or feed assessment.'}); tb[tid]=test
 write(sp,sf,list(sb.values())); write(tp,tf,list(tb.values()))
 print('Recorded Texas AB-cohort: Mills, Mitchell, Montague, and Montgomery')
if __name__=='__main__': main()
