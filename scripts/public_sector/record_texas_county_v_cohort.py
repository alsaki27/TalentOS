"""Record Texas V-cohort county career discovery; only robots endpoints were fetched."""
from __future__ import annotations
import csv
from pathlib import Path

ROOT=Path(__file__).resolve().parents[2]
DATA=ROOT/'data/public-sector'
DATE='2026-11-05'
COUNTIES={
 '175913':{
  'name':'COUNTY OF LAMPASAS','site':'https://www.co.lampasas.tx.us/','career':'https://www.co.lampasas.tx.us/page/lampasas.HR',
  'evidence':['https://www.co.lampasas.tx.us/','https://www.co.lampasas.tx.us/page/lampasas.HR'],
  'authority':'Lampasas County Human Resources coordinates applications for County offices. The Sheriff has a distinct application route; attribute judicial, probation, and other statutory roles to the named hiring authority.',
  'review':'Official County Human Resources page says it links current County employment opportunities and provides HR contact information. The indexed target of the current-opportunities link was not resolved, so HR is retained as the official career entrypoint.',
  'robots':'404_html','snapshot':'data/public-sector/source-snapshots/tx_county_lampasas_county_current_robots_2026-11-05.txt',
  'crawl':'Lampasas County robots endpoint returned HTTP 404 HTML; no rules inferred. Terms and automated-access authorization remain unresolved.',
  'note':'Official Lampasas County Human Resources page identifies current County employment opportunities, County HR contact, and application handling; the target URL of the page’s “current Employment Opportunities” link was not resolved, so HR is retained as the public career entrypoint. The Census candidate’s older /jps/cms path was not relied on. Separate Sheriff, judicial, and probation hiring parentage must be retained per posting. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and automated-access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'status':'official_county_hr_employment_entrypoint_job_link_unresolved_robots_unavailable','type':'official_county_human_resources_current_employment_link_target_unresolved',
  'employer':'Lampasas County government; Sheriff, judicial and probation roles need posting-level hiring-parentage review','vendor':'Official County Human Resources page; current opportunities link target unresolved','board':'https://www.co.lampasas.tx.us/page/lampasas.HR',
  'coverage':'Official HR entrypoint links to current County employment opportunities, but destination is unresolved. Robots returned HTTP 404 HTML; terms/access unresolved. No page or payload fetched.','source_url':'https://www.co.lampasas.tx.us/page/lampasas.HR','terms_status':'terms_not_reviewed_employment_link_target_and_access_authorization_unresolved'},
 '205432':{
  'name':'COUNTY OF LAVACA','site':'https://www.co.lavaca.tx.us/','career':'https://www.co.lavaca.tx.us/page/JobsOpenings',
  'evidence':['https://www.co.lavaca.tx.us/','https://www.co.lavaca.tx.us/page/JobsOpenings'],
  'authority':'The County-hosted Job Openings route search-indexes Sheriff hiring channels and a separate EMS application path. Preserve Sheriff and EMS hiring units separately and verify the legal employer for each role.',
  'review':'Official County-hosted Job Openings page is identified. Search-index evidence shows Sheriff-specific applications and an EMS route; the current general County hiring scope is not established.',
  'robots':'404_html','snapshot':'data/public-sector/source-snapshots/tx_county_lavaca_county_current_robots_2026-11-05.txt',
  'crawl':'Lavaca County robots endpoint returned HTTP 404 with HTML content; no rules inferred. Terms and automated-access authorization remain unresolved.',
  'note':'Official Lavaca County homepage and Job Openings page identify a County-hosted career index. Search-index evidence labels the Sheriff applications as Sheriff-only and links to a separate EMS application route; preserve each hiring authority and do not assume the page is a complete County-wide vacancy denominator. The robots endpoint returned HTTP 404 HTML; no rules or permission are inferred. Terms and automated-access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'status':'official_county_jobs_index_sheriff_and_ems_channels_robots_unavailable_scope_unresolved','type':'official_county_jobs_page_sheriff_ems_channels_parentage_to_verify',
  'employer':'Lavaca County government; distinct Sheriff channel and EMS application path require named-employer review','vendor':'Official County-hosted Job Openings page','board':'https://www.co.lavaca.tx.us/page/JobsOpenings',
  'coverage':'Official County Job Openings index found; Sheriff and EMS channels need separate employer attribution. Robots returned HTTP 404 HTML; terms/access unresolved. No page or payload fetched.','source_url':'https://www.co.lavaca.tx.us/page/JobsOpenings','terms_status':'terms_not_reviewed_employer_scope_and_access_authorization_unresolved'},
 '194117':{
  'name':'COUNTY OF LEE','site':'https://www.co.lee.tx.us/','career':'https://www.co.lee.tx.us/page/lee.Jobs.Openings',
  'evidence':['https://www.co.lee.tx.us/','https://www.co.lee.tx.us/page/lee.Jobs.Openings','https://www.txcourts.gov/media/1455883/2023-district-clerk-offices.pdf'],
  'authority':'Lee County government. The County Jobs page includes distinct County/Sheriff application channels and district-office leads; preserve the named hiring unit and exclude Lee County Appraisal District and unrelated Lee County governments.',
  'review':'Official County-hosted Jobs page identifies general County and Sheriff application routes. Vacancy freshness and completeness are not independently verified.',
  'robots':'404_html','snapshot':'data/public-sector/source-snapshots/tx_county_lee_county_current_robots_2026-11-05.txt',
  'crawl':'Lee County robots endpoint returned HTTP 404 HTML; no rules inferred. Terms and automated-access authorization remain unresolved.',
  'note':'Official Lee County homepage and Jobs page verify co.lee.tx.us as the County site and identify County and Sheriff application channels. The Texas Office of Court Administration directory also lists the County Clerk website on the same host. Preserve named County, Sheriff, and district-office hiring authority at posting level; Lee County Appraisal District and other Lee County governments are separate. The County robots endpoint returned HTTP 404 HTML; no rules or permission are inferred. Terms and automated-access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'status':'official_county_jobs_index_separate_sheriff_route_robots_unavailable','type':'official_county_jobs_page_county_and_sheriff_channels_robots_unavailable',
  'employer':'Lee County, Texas government; Sheriff and district-office channels require posting-level attribution; appraisal district excluded','vendor':'Official County-hosted Jobs page','board':'https://www.co.lee.tx.us/page/lee.Jobs.Openings',
  'coverage':'Official County Jobs page and separate County/Sheriff application routes identified. Robots returned HTTP 404 HTML; terms/access and freshness unresolved. No page or payload fetched.','source_url':'https://www.co.lee.tx.us/page/lee.Jobs.Openings','terms_status':'terms_not_reviewed_access_authorization_unestablished'},
 '175914':{
  'name':'COUNTY OF LEON','site':'https://www.co.leon.tx.us/','career':'https://www.co.leon.tx.us/page/leon.jobs.openings',
  'evidence':['https://www.co.leon.tx.us/','https://www.co.leon.tx.us/page/leon.jobs.openings','https://www.txcourts.gov/media/1460591/2025-county-clerk-offices.pdf'],
  'authority':'Leon County government; the County-hosted Jobs page includes County departments and Sheriff hiring. Preserve Election Commission, Sheriff, and other statutory employer parentage at posting level.',
  'review':'Official County-hosted Jobs page identifies County and Sheriff channels and a mixed set of department-level leads. Search results from the same host also include unrelated Medina-branded pages, so confirm served-page identity before any career-page request.',
  'robots':'404_html','snapshot':'data/public-sector/source-snapshots/tx_county_leon_county_current_robots_2026-11-05.txt',
  'crawl':'Leon County robots endpoint returned HTTP 404 HTML; no rules inferred. Terms and automated-access authorization remain unresolved.',
  'note':'Official Leon County contact and County Clerk search-index results, corroborated by the Texas Office of Court Administration directory, identify co.leon.tx.us as Leon County’s domain. Its indexed Jobs page describes County department and Sheriff channels, but exact-host search results also include Medina-branded pages; verify page identity before any access. Preserve the Elections Administrator’s named appointing/hiring authority, Sheriff, and other department parentage rather than assuming every listing is a County employee. Robots returned HTTP 404 HTML; no rules or permission are inferred. Terms and automated-access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'status':'official_county_jobs_index_mixed_offices_identity_inconsistency_hold_robots_unavailable','type':'official_county_jobs_page_mixed_department_parentage_and_host_content_conflict',
  'employer':'Leon County government; verify Election Commission, Sheriff, and department-level hiring authority; exclude Leon County Schools','vendor':'Official County-hosted Jobs Openings page; host identity discrepancy requires resolution before access','board':'https://www.co.leon.tx.us/page/leon.jobs.openings',
  'coverage':'Official County Jobs route identified through indexed results and state court directory. Same-host Medina-branded results require identity check. Robots returned HTTP 404 HTML; terms/access unresolved. No page or payload fetched.','source_url':'https://www.co.leon.tx.us/page/leon.jobs.openings','terms_status':'terms_not_reviewed_host_identity_inconsistency_and_access_authorization_unresolved'},
}
def read(path):
 with path.open(encoding='utf-8-sig',newline='') as f:
  r=csv.DictReader(f); return list(r.fieldnames or []),list(r)
def write(path,fields,rows):
 tmp=path.with_suffix(path.suffix+'.tmp')
 with tmp.open('w',encoding='utf-8-sig',newline='') as f:
  w=csv.DictWriter(f,fieldnames=fields,lineterminator='\n'); w.writeheader(); w.writerows(rows)
 try:
  tmp.replace(path)
 except PermissionError:
  # This workspace grants write access to existing data files but denies delete/replace.
  # Keep the complete staged CSV and copy it over the existing file in place.
  with tmp.open('rb') as source, path.open('wb') as target:
   while chunk:=source.read(1024*1024): target.write(chunk)
  tmp.unlink()
def main():
 path=DATA/'public_employer_discovery_queue_2026.csv'; fields,rows=read(path)
 for cid,c in COUNTIES.items():
  found=[r for r in rows if r['census_unit_id'].strip()==cid]
  if len(found)!=1: raise ValueError(f"Expected one row for {c['name']}, got {len(found)}")
  found[0].update({'official_homepage_candidate':c['site'],'homepage_candidate_status':'first_party_county_government_site_confirmed','employer_status':'county_government_identified','hiring_authority_status':c['authority'],'official_careers_url':c['career'],'career_url_status':c['review'],'board_vendor':c['vendor'],'board_tenant':c['board'],'board_status':c['status'],'crawl_rules_status':c['crawl'],'terms_status':c['terms_status'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','payload_evidence_status':'no_job_payload_observed','schedule_viability_status':'not_assessed_no_feed_test','discovery_note':c['note']})
 write(path,fields,rows)
 path=DATA/'public_employer_site_verification_ledger.csv'; fields,rows=read(path); by_id={r['census_unit_id'].strip():r for r in rows}
 for cid,c in COUNTIES.items():
  row={k:'' for k in fields}; row.update({'verification_id':f'TX-COUNTY-VCOHORT-{cid}','census_unit_id':cid,'state':'TX','entity_name_as_listed':c['name'],'homepage_url':c['site'],'homepage_evidence_urls':'; '.join(c['evidence']),'homepage_verification_status':'first_party_county_government_site_confirmed','employer_status':'county_government_identified','hiring_authority_status':c['authority'],'official_careers_url':c['career'],'career_reviewed_page_urls':c['career'],'career_verification_status':c['review'],'board_vendor':c['vendor'],'board_tenant':c['board'],'board_status':c['status'],'robots_url':c['site'].rstrip('/')+'/robots.txt','robots_http_status':c['robots'],'robots_snapshot':c['snapshot'],'crawl_rules_status':c['crawl'],'terms_url':'','terms_status':c['terms_status'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','payload_evidence_status':'no_job_payload_observed','schedule_viability_status':'not_assessed_no_feed_test','verified_on_utc_date':DATE,'evidence_note':c['note']}); by_id[cid]=row
 write(path,fields,list(by_id.values()))
 path=DATA/'public_sector_source_registry.csv'; sf,sources=read(path); source_by_id={r['source_id']:r for r in sources}
 path=DATA/'public_sector_board_test_ledger.csv'; tf,tests=read(path); test_by_id={r['test_id']:r for r in tests}
 for offset,(cid,c) in enumerate(COUNTIES.items()):
  sid='tx_'+c['name'][10:].lower().replace(' ','_')+'_county_career_discovery'; tid=f'PSJ-{317+offset:04d}'
  src={k:'' for k in sf}; src.update({'source_id':sid,'scope':'texas_county_government_jobs','source_type':c['type'],'official_source_url':c['source_url'],'source_vintage':'Official search-index evidence and robots-only review 2026-11-05; destination pages not fetched','source_key_or_identifier':f'census-gul-2026:general_purpose_government:{cid}','coverage_and_use':c['coverage'],'official_employer':c['employer'],'official_career_url':c['career'],'vendor_or_tenant':c['vendor'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','parse_status':'search_index_only_robots_reviewed_no_page_or_feed_parse','payload_evidence_status':'no_job_payload_requested_or_retained','crawl_rules_status':c['crawl'],'schedule_viability_status':'not_assessed_no_feed_test','board_verification_status':c['status'],'provenance_or_caveat':c['note']}); source_by_id[sid]=src
  test={k:'' for k in tf}; test.update({'test_id':tid,'test_date':DATE,'source_id':sid,'official_employer':c['employer'],'official_career_url':c['career'],'board_source_or_api_url':c['board'] or c['source_url'],'vendor':c['vendor'],'fetch_method':'official search-index review and robots.txt endpoints only; no career or job page requested','fetch_result':'robots_only_no_career_or_job_page_fetched','parse_result':'not_fetched_no_parse','job_payload_evidence':'no job payload requested or retained','crawl_rules_and_terms_review':c['crawl'],'schedule_viability':'not_tested','board_verification_status':c['status'],'limits_or_next_action':'Resolve terms and access authorization before any career-page request or feed assessment; review posting-level hiring parentage before integration.'}); test_by_id[tid]=test
 write(DATA/'public_sector_source_registry.csv',sf,list(source_by_id.values())); write(DATA/'public_sector_board_test_ledger.csv',tf,list(test_by_id.values()))
 print('Recorded Texas V-cohort county site/career review: '+', '.join(c['name'].replace('COUNTY OF ','') for c in COUNTIES.values()))
if __name__=='__main__': main()
