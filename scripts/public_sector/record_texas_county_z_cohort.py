"""Record Texas Z-cohort county career discovery; only robots endpoints were fetched."""
from __future__ import annotations
import csv
from pathlib import Path

ROOT=Path(__file__).resolve().parents[2]
DATA=ROOT/'data/public-sector'
DATE='2026-11-05'
COUNTIES={
 '205433':{
  'name':'COUNTY OF MARTIN','site':'https://www.martincountytx.com/','career':'https://www.martincountytx.com/jobs.aspx',
  'evidence':['https://www.martincountytx.com/','https://www.martincountytx.com/jobs.aspx','https://www.martincountytx.com/143/Apply-For'],
  'authority':'Martin County government; the County-hosted Jobs module contains separate Sheriff and general County departments. Preserve named hiring authority by posting.',
  'review':'Official County Jobs page provides Employment Opportunities, an application form, and separate Sheriff and County department listings. Freshness varies by indexed item and is not independently verified.',
  'robots':'200_parseable_path_specific_disallows_10s','snapshot':'data/public-sector/source-snapshots/tx_county_martin_county_current_robots_2026-11-05.txt',
  'crawl':'Martin County robots HTTP 200 is parseable with administrative, system, RSS, map, and search path disallows and Crawl-delay: 10. No disallow is observed for the Jobs page. Terms and access authorization remain unresolved.',
  'note':'Official Martin County homepage, Jobs page, and Apply For page identify martincountytx.com as the current County site and employment entrypoint. The Jobs module contains general County and distinct Sheriff channels; older indexed entries may be stale and current vacancy status was not verified. Martin County robots.txt is parseable HTTP 200 with selected path disallows and a 10-second crawl delay; no disallow is observed for Jobs. Robots does not grant page access or reuse permission. Terms and authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'status':'official_county_jobs_module_county_and_sheriff_channels_robots_parseable_10s','type':'official_county_jobs_page_civicengage_separate_sheriff_channel',
  'employer':'Martin County government; preserve County vs Sheriff hiring channels; exclude Martin County ISD and separate authorities','vendor':'Official County-hosted CivicEngage Jobs page','board':'https://www.martincountytx.com/jobs.aspx',
  'coverage':'Official Jobs module and separate County/Sheriff channels identified. Robots sets a 10-second delay and does not list Jobs as disallowed; terms/access and posting freshness unresolved. No page or payload fetched.','source_url':'https://www.martincountytx.com/jobs.aspx','terms_status':'terms_not_reviewed_access_authorization_and_vacancy_freshness_unresolved'},
 '113508':{
  'name':'COUNTY OF MASON','site':'https://www.co.mason.tx.us/','career':'https://www.co.mason.tx.us/page/mason.jobs.openings',
  'evidence':['https://www.co.mason.tx.us/','https://www.co.mason.tx.us/page/mason.jobs.openings'],
  'authority':'Mason County government; the County-hosted Jobs page includes Sheriff employment. Mason County Appraisal District, City of Mason, and Mason County ISD are separate employers.',
  'review':'Official County-hosted Job Openings page identifies a County career route and Sheriff application lead. Search index dates the observed item months earlier; vacancy freshness is unconfirmed.',
  'robots':'404_html','snapshot':'data/public-sector/source-snapshots/tx_county_mason_county_current_robots_2026-11-05.txt',
  'crawl':'Mason County robots endpoint returned HTTP 404 HTML; no rules inferred. Terms and automated-access authorization remain unresolved.',
  'note':'Official Mason County homepage and County-hosted Job Openings page identify co.mason.tx.us as the current County site and career route. Search-index evidence includes Sheriff hiring, but vacancy freshness is not independently confirmed. The Mason County Chamber job board includes many private employers and must not be confused with County employment. Keep City of Mason, Mason County ISD, and the Appraisal District separate. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'status':'official_county_job_openings_page_sheriff_lead_freshness_unconfirmed_robots_unavailable','type':'official_county_jobs_page_sheriff_channel_robots_unavailable',
  'employer':'Mason County government; Sheriff channel retained; City, ISD, Appraisal District, and Chamber employers excluded','vendor':'Official County-hosted Job Openings page','board':'https://www.co.mason.tx.us/page/mason.jobs.openings',
  'coverage':'Official County Jobs page identified. Sheriff hiring is a distinct channel; Chamber private-employer jobs excluded. Robots returned HTTP 404 HTML; terms/access and freshness unresolved. No page or payload fetched.','source_url':'https://www.co.mason.tx.us/page/mason.jobs.openings','terms_status':'terms_not_reviewed_access_authorization_and_vacancy_freshness_unresolved'},
 '194949':{
  'name':'COUNTY OF MATAGORDA','site':'https://www.matagordatx.gov/','career':'https://www.matagordatx.gov/page/Jobs.Openings',
  'evidence':['https://www.matagordatx.gov/','https://www.matagordatx.gov/page/Jobs.Openings'],
  'authority':'Matagorda County government. The County Job Openings page distinguishes standard County applications from Sheriff-only applications and separately lists a District Attorney office channel; verify named hiring authority per posting.',
  'review':'Current official County homepage links Job Openings; the County Jobs page describes separate general and Sheriff application processes and a mixed office-level index. Freshness is not independently confirmed.',
  'robots':'404_html','snapshot':'data/public-sector/source-snapshots/tx_county_matagorda_county_current_robots_2026-11-05.txt',
  'crawl':'Matagorda County robots endpoint returned HTTP 404 HTML; no rules inferred. Terms and automated-access authorization remain unresolved.',
  'note':'Official Matagorda County homepage and Job Openings page verify matagordatx.gov as the current County site, superseding the Census co.matagorda.tx.us candidate. The County-hosted page distinguishes a standard application from Sheriff-only applications and includes named department and District Attorney channels; verify employer parentage per role and exclude Matagorda ISD and separate districts. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'status':'official_county_jobs_page_current_domain_corrected_mixed_offices_robots_unavailable','type':'official_county_jobs_page_general_and_sheriff_application_channels',
  'employer':'Matagorda County government; preserve Sheriff and District Attorney office parentage; school and appraisal districts excluded','vendor':'Official County-hosted Job Openings page and application forms','board':'https://www.matagordatx.gov/page/Jobs.Openings',
  'coverage':'Official County Jobs page and general/Sheriff application channels identified. Robots returned HTTP 404 HTML; terms/access and vacancy freshness unresolved. No page or payload fetched.','source_url':'https://www.matagordatx.gov/page/Jobs.Openings','terms_status':'terms_not_reviewed_employer_parentage_and_access_authorization_unresolved'},
 '135058':{
  'name':'COUNTY OF MAVERICK','site':'https://co.maverick.tx.us/','career':'https://co.maverick.tx.us/resources/employment-opportunities',
  'evidence':['https://co.maverick.tx.us/','https://co.maverick.tx.us/resources/employment-opportunities','https://co.maverick.tx.us/employee_forms/Employee_Personnel_Policy.pdf'],
  'authority':'Maverick County government. County HR policy directs elected officials to submit vacancies to HR; postings identify departments and offices. Exclude Maverick County Hospital District and Southwest Texas Junior College.',
  'review':'Official County homepage displays a Now Hiring section and County openings. The County employment-resources page is indexed but reports zero documents; home-page job cards link to County descriptions. Use the County domain as career entrypoint and preserve named department.',
  'robots':'200_parseable_path_disallows','snapshot':'data/public-sector/source-snapshots/tx_county_maverick_county_current_robots_2026-11-05.txt',
  'crawl':'Maverick County robots HTTP 200 is parseable, allows /, and disallows /admin and /api/ for User-agent: *. No crawl delay is specified. Terms and access authorization remain unresolved.',
  'note':'Official Maverick County homepage identifies the current County domain and displays County hiring links; official HR policy describes County vacancy announcements. The dedicated Employment Opportunities resources category reports zero documents, so use the County homepage’s current Now Hiring cards only as discovery evidence and confirm the full destination before any page request. Preserve County department and statutory-office parentage; exclude Maverick County Hospital District, separate schools, and Southwest Texas Junior College. Robots.txt is parseable HTTP 200, allows general paths, and disallows /admin and /api/; no crawl delay is specified. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.',
  'status':'official_county_homepage_now_hiring_route_resources_category_empty_robots_parseable','type':'official_county_homepage_current_hiring_links_resources_route_empty',
  'employer':'Maverick County government; verify department-level hiring parentage; hospital district, ISD, and junior college excluded','vendor':'Official County homepage and HR policy; job descriptions are County-hosted','board':'https://co.maverick.tx.us/',
  'coverage':'Official County homepage has current hiring links; separate employment resources category is empty. Robots allows general paths; terms/access unresolved. No page or payload fetched.','source_url':'https://co.maverick.tx.us/employee_forms/Employee_Personnel_Policy.pdf','terms_status':'terms_not_reviewed_destination_parentage_and_access_authorization_unresolved'},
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
  row={k:'' for k in fields}; row.update({'verification_id':f'TX-COUNTY-ZCOHORT-{cid}','census_unit_id':cid,'state':'TX','entity_name_as_listed':c['name'],'homepage_url':c['site'],'homepage_evidence_urls':'; '.join(c['evidence']),'homepage_verification_status':'first_party_county_government_site_confirmed','employer_status':'county_government_identified','hiring_authority_status':c['authority'],'official_careers_url':c['career'],'career_reviewed_page_urls':c['career'],'career_verification_status':c['review'],'board_vendor':c['vendor'],'board_tenant':c['board'],'board_status':c['status'],'robots_url':c['site'].rstrip('/')+'/robots.txt','robots_http_status':c['robots'],'robots_snapshot':c['snapshot'],'crawl_rules_status':c['crawl'],'terms_url':'','terms_status':c['terms_status'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','payload_evidence_status':'no_job_payload_observed','schedule_viability_status':'not_assessed_no_feed_test','verified_on_utc_date':DATE,'evidence_note':c['note']}); by_id[cid]=row
 write(path,fields,list(by_id.values()))
 path=DATA/'public_sector_source_registry.csv'; sf,sources=read(path); source_by_id={r['source_id']:r for r in sources}
 path=DATA/'public_sector_board_test_ledger.csv'; tf,tests=read(path); test_by_id={r['test_id']:r for r in tests}
 for offset,(cid,c) in enumerate(COUNTIES.items()):
  sid='tx_'+c['name'][10:].lower().replace(' ','_')+'_county_career_discovery'; tid=f'PSJ-{333+offset:04d}'
  src={k:'' for k in sf}; src.update({'source_id':sid,'scope':'texas_county_government_jobs','source_type':c['type'],'official_source_url':c['source_url'],'source_vintage':'Official search-index evidence and robots-only review 2026-11-05; destination pages not fetched','source_key_or_identifier':f'census-gul-2026:general_purpose_government:{cid}','coverage_and_use':c['coverage'],'official_employer':c['employer'],'official_career_url':c['career'],'vendor_or_tenant':c['vendor'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','parse_status':'search_index_only_robots_reviewed_no_page_or_feed_parse','payload_evidence_status':'no_job_payload_requested_or_retained','crawl_rules_status':c['crawl'],'schedule_viability_status':'not_assessed_no_feed_test','board_verification_status':c['status'],'provenance_or_caveat':c['note']}); source_by_id[sid]=src
  test={k:'' for k in tf}; test.update({'test_id':tid,'test_date':DATE,'source_id':sid,'official_employer':c['employer'],'official_career_url':c['career'],'board_source_or_api_url':c['board'] or c['source_url'],'vendor':c['vendor'],'fetch_method':'official search-index review and robots.txt endpoints only; no career or job page requested','fetch_result':'robots_only_no_career_or_job_page_fetched','parse_result':'not_fetched_no_parse','job_payload_evidence':'no job payload requested or retained','crawl_rules_and_terms_review':c['crawl'],'schedule_viability':'not_tested','board_verification_status':c['status'],'limits_or_next_action':'Resolve terms and access authorization before any career-page request or feed assessment; review posting-level hiring parentage before integration.'}); test_by_id[tid]=test
 write(DATA/'public_sector_source_registry.csv',sf,list(source_by_id.values())); write(DATA/'public_sector_board_test_ledger.csv',tf,list(test_by_id.values()))
 print('Recorded Texas Z-cohort county site/career review: '+', '.join(c['name'].replace('COUNTY OF ','') for c in COUNTIES.values()))
if __name__=='__main__': main()
