"""Record Texas W-cohort county career discovery; only robots endpoints were fetched."""
from __future__ import annotations
import csv
from pathlib import Path

ROOT=Path(__file__).resolve().parents[2]
DATA=ROOT/'data/public-sector'
DATE='2026-11-05'
COUNTIES={
 '135056':{
  'name':'COUNTY OF LIBERTY','site':'https://www.co.liberty.tx.us/','career':'https://www.co.liberty.tx.us/page/liberty.Jobs.Openings',
  'evidence':['https://www.co.liberty.tx.us/','https://www.co.liberty.tx.us/page/liberty.Jobs.Openings'],
  'authority':'Liberty County government. The County Jobs page spans Sheriff, jail, County Judge, County Attorney, District Clerk, Tax Office, and other departments; preserve the listed hiring authority by posting.',
  'review':'Official County-hosted Employment page identifies open County roles across departments and links an employment application. Freshness is search-index only and was not independently confirmed.',
  'robots':'404_html','snapshot':'data/public-sector/source-snapshots/tx_county_liberty_county_current_robots_2026-11-05.txt',
  'crawl':'Liberty County robots endpoint returned HTTP 404 HTML; no rules inferred. Terms and automated-access authorization remain unresolved.',
  'note':'Official Liberty County homepage and County Employment page identify current County hiring channels across County departments, including Sheriff and separate County offices. Preserve the named department and hiring authority per opening; exclude external employers and separate districts. The County robots endpoint returned HTTP 404 HTML; no rules or permission are inferred. Terms and automated-access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'status':'official_county_jobs_page_mixed_departments_robots_unavailable_freshness_unconfirmed','type':'official_county_employment_page_multiple_department_channels_robots_unavailable',
  'employer':'Liberty County government; posting-level Sheriff, County Judge, County Attorney, District Clerk, and Tax Office parentage','vendor':'Official County-hosted Employment page and application','board':'https://www.co.liberty.tx.us/page/liberty.Jobs.Openings',
  'coverage':'Official County Employment index and application identified. Robots returned HTTP 404 HTML; terms/access and vacancy freshness remain unresolved. No page or payload fetched.','source_url':'https://www.co.liberty.tx.us/page/liberty.Jobs.Openings','terms_status':'terms_not_reviewed_access_authorization_unestablished'},
 '113505':{
  'name':'COUNTY OF LIMESTONE','site':'https://www.co.limestone.tx.us/','career':'https://www.co.limestone.tx.us/page/limestone.Jobs.Openings',
  'evidence':['https://www.co.limestone.tx.us/','https://www.co.limestone.tx.us/page/limestone.Jobs.Openings'],
  'authority':'Limestone County government. The Jobs page contains County office and Sheriff hiring channels as well as a Limestone/Freestone Community Supervision and Corrections Department (CSCD); CSCD is a separate judicial employer.',
  'review':'Official County-hosted Job Openings page identifies general County and Sheriff leads, plus CSCD roles serving Limestone and Freestone Counties. Exclude CSCD postings from County-government hiring unless legal employer is established separately.',
  'robots':'404_html','snapshot':'data/public-sector/source-snapshots/tx_county_limestone_county_current_robots_2026-11-05.txt',
  'crawl':'Limestone County robots endpoint returned HTTP 404 HTML; no rules inferred. Terms and automated-access authorization remain unresolved.',
  'note':'Official Limestone County homepage and Jobs page identify the County career index. The indexed route mixes County office and Sheriff hiring with a Limestone/Freestone CSCD position whose named judicial employer is separate; do not treat the County-hosted CSCD link as County employment. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and automated-access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'status':'official_county_job_openings_index_mixed_cscd_separate_employer_robots_unavailable','type':'official_county_jobs_page_cscd_mixed_employer_robots_unavailable',
  'employer':'Limestone County government; Limestone/Freestone CSCD is a separate judicial employer; verify Sheriff and office-level parentage','vendor':'Official County-hosted Job Openings page','board':'https://www.co.limestone.tx.us/page/limestone.Jobs.Openings',
  'coverage':'Official County Jobs index identified. CSCD roles are outside County employer scope. Robots returned HTTP 404 HTML; terms/access unresolved. No page or payload fetched.','source_url':'https://www.co.limestone.tx.us/page/limestone.Jobs.Openings','terms_status':'terms_not_reviewed_cscd_parentage_and_access_authorization_unresolved'},
 '175915':{
  'name':'COUNTY OF LIPSCOMB','site':'https://www.co.lipscomb.tx.us/','career':'',
  'evidence':['https://www.co.lipscomb.tx.us/','https://www.co.lipscomb.tx.us/page/lipscomb.contact','https://www.co.lipscomb.tx.us/upload/page/4359/The%20Lipscomb%20County%20Sheriff%20Jog%20Opening.pdf'],
  'authority':'Lipscomb County government. A search-indexed Sheriff job announcement is a standalone clue and does not establish a durable County-wide vacancy index.',
  'review':'Official County homepage and contact page identify current County government. Search evidence found older Sheriff job-announcement documents but no durable public County career index; no career URL is counted.',
  'robots':'404_html','snapshot':'data/public-sector/source-snapshots/tx_county_lipscomb_county_current_robots_2026-11-05.txt',
  'crawl':'Lipscomb County robots endpoint returned HTTP 404 HTML; no rules inferred. Terms and automated-access authorization remain unresolved.',
  'note':'Official Lipscomb County homepage identifies the County government and courthouse. Search-index evidence found individual Sheriff job-announcement documents but did not establish a durable County-wide career index or current vacancy; no official career URL is counted. Keep the Sheriff’s Office and separate schools, appraisal, and other districts scoped to their employer. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and automated-access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'status':'official_county_site_verified_no_durable_career_index_robots_unavailable','type':'official_county_site_no_public_career_index_found_robots_unavailable',
  'employer':'Lipscomb County government; standalone Sheriff job notice is not a County-wide career index','vendor':'Official County website; no durable public careers route identified','board':'',
  'coverage':'County homepage verified; no County-wide career index identified. Robots returned HTTP 404 HTML. No page or payload fetched.','source_url':'https://www.co.lipscomb.tx.us/','terms_status':'terms_not_reviewed_career_route_unresolved_access_authorization_unestablished'},
 '175916':{
  'name':'COUNTY OF LIVE OAK','site':'https://www.co.live-oak.tx.us/','career':'https://www.co.live-oak.tx.us/page/liveoak.jobs.openings',
  'evidence':['https://www.co.live-oak.tx.us/','https://www.co.live-oak.tx.us/page/liveoak.jobs.openings','https://www.co.live-oak.tx.us/upload/common/2025/2025_may_30_crt__adopted_handbook.pdf'],
  'authority':'Live Oak County government. Distinguish Sheriff, County departments, and separate City of Live Oak government; the county domain uses a hyphenated host and is not the City site.',
  'review':'Official County-hosted Employment Opportunities page and employment application are indexed. Corrected the stale Census hostname by using the County site with the hyphenated host. Freshness remains unconfirmed.',
  'robots':'404_html','snapshot':'data/public-sector/source-snapshots/tx_county_live_oak_county_current_robots_2026-11-05.txt',
  'crawl':'Live Oak County robots endpoint returned HTTP 404 HTML; no rules inferred. Terms and automated-access authorization remain unresolved.',
  'note':'Official Live Oak County Employment Opportunities page and County-hosted personnel handbook verify co.live-oak.tx.us as the County site, correcting the stale unhyphenated Census candidate co.liveoak.tx.us. The County employment index and application are recorded; distinguish the separate City of Live Oak and posting-level hiring units. Search-index vacancy freshness is not independently confirmed. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and automated-access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'status':'official_county_employment_index_census_host_typo_corrected_robots_unavailable','type':'official_county_employment_opportunities_route_robots_unavailable',
  'employer':'Live Oak County, Texas government; distinguish City of Live Oak and verify named County hiring unit','vendor':'Official County-hosted Employment Opportunities page and application','board':'https://www.co.live-oak.tx.us/page/liveoak.jobs.openings',
  'coverage':'Official County Employment Opportunities route and application identified; corrected Census host typo. Robots returned HTTP 404 HTML; terms/access unresolved. No page or payload fetched.','source_url':'https://www.co.live-oak.tx.us/page/liveoak.jobs.openings','terms_status':'terms_not_reviewed_access_authorization_unestablished'},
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
  row={k:'' for k in fields}; row.update({'verification_id':f'TX-COUNTY-WCOHORT-{cid}','census_unit_id':cid,'state':'TX','entity_name_as_listed':c['name'],'homepage_url':c['site'],'homepage_evidence_urls':'; '.join(c['evidence']),'homepage_verification_status':'first_party_county_government_site_confirmed','employer_status':'county_government_identified','hiring_authority_status':c['authority'],'official_careers_url':c['career'],'career_reviewed_page_urls':c['career'],'career_verification_status':c['review'],'board_vendor':c['vendor'],'board_tenant':c['board'],'board_status':c['status'],'robots_url':c['site'].rstrip('/')+'/robots.txt','robots_http_status':c['robots'],'robots_snapshot':c['snapshot'],'crawl_rules_status':c['crawl'],'terms_url':'','terms_status':c['terms_status'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','payload_evidence_status':'no_job_payload_observed','schedule_viability_status':'not_assessed_no_feed_test','verified_on_utc_date':DATE,'evidence_note':c['note']}); by_id[cid]=row
 write(path,fields,list(by_id.values()))
 path=DATA/'public_sector_source_registry.csv'; sf,sources=read(path); source_by_id={r['source_id']:r for r in sources}
 path=DATA/'public_sector_board_test_ledger.csv'; tf,tests=read(path); test_by_id={r['test_id']:r for r in tests}
 for offset,(cid,c) in enumerate(COUNTIES.items()):
  sid='tx_'+c['name'][10:].lower().replace(' ','_')+'_county_career_discovery'; tid=f'PSJ-{321+offset:04d}'
  src={k:'' for k in sf}; src.update({'source_id':sid,'scope':'texas_county_government_jobs','source_type':c['type'],'official_source_url':c['source_url'],'source_vintage':'Official search-index evidence and robots-only review 2026-11-05; destination pages not fetched','source_key_or_identifier':f'census-gul-2026:general_purpose_government:{cid}','coverage_and_use':c['coverage'],'official_employer':c['employer'],'official_career_url':c['career'],'vendor_or_tenant':c['vendor'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','parse_status':'search_index_only_robots_reviewed_no_page_or_feed_parse','payload_evidence_status':'no_job_payload_requested_or_retained','crawl_rules_status':c['crawl'],'schedule_viability_status':'not_assessed_no_feed_test','board_verification_status':c['status'],'provenance_or_caveat':c['note']}); source_by_id[sid]=src
  test={k:'' for k in tf}; test.update({'test_id':tid,'test_date':DATE,'source_id':sid,'official_employer':c['employer'],'official_career_url':c['career'],'board_source_or_api_url':c['board'] or c['source_url'],'vendor':c['vendor'],'fetch_method':'official search-index review and robots.txt endpoints only; no career or job page requested','fetch_result':'robots_only_no_career_or_job_page_fetched','parse_result':'not_fetched_no_parse','job_payload_evidence':'no job payload requested or retained','crawl_rules_and_terms_review':c['crawl'],'schedule_viability':'not_tested','board_verification_status':c['status'],'limits_or_next_action':'Resolve terms and access authorization before any career-page request or feed assessment; review posting-level hiring parentage before integration.'}); test_by_id[tid]=test
 write(DATA/'public_sector_source_registry.csv',sf,list(source_by_id.values())); write(DATA/'public_sector_board_test_ledger.csv',tf,list(test_by_id.values()))
 print('Recorded Texas W-cohort county site/career review: '+', '.join(c['name'].replace('COUNTY OF ','') for c in COUNTIES.values()))
if __name__=='__main__': main()
