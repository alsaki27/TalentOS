"""Record Texas M-cohort county career discovery; only robots endpoints were fetched."""
from __future__ import annotations
import csv
from pathlib import Path

ROOT=Path(__file__).resolve().parents[2]
DATA=ROOT/'data/public-sector'
DATE='2026-11-05'
COUNTIES={
 '135045':{
  'name':'COUNTY OF GRAY','site':'https://www.co.gray.tx.us/','career':'',
  'evidence':['https://www.co.gray.tx.us/','https://www.co.gray.tx.us/upload/page/2004/2023/Elections%20Administrator%20Assistant%20-%20Job%20Description.pdf'],
  'authority':'Gray County government; role-specific hiring authority can vary by elected office and department.',
  'review':'Official County homepage verified, but no current County-wide career index was identified. Search-indexed County application material is stale and is not counted as a current career route.',
  'robots':'404_html','snapshot':'data/public-sector/source-snapshots/tx_county_gray_county_current_robots_2026-11-05.txt',
  'crawl':'Gray County robots endpoint returned HTTP 404 HTML; no rules inferred. Terms and automated-access authorization not established.',
  'note':'The official Gray County homepage is verified from first-party County search-index evidence. Search-indexed County hiring material was several years old and did not establish a current County-wide career index; no vacancy details were retained. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and automated-access authorization remain unestablished. No County, career, application, or job page was requested.',
  'status':'official_county_site_verified_no_current_career_route_identified','type':'official_county_site_no_current_career_route',
  'employer':'Gray County government; attribute any later posting to its named County office or hiring authority','vendor':'Official County domain; no current countywide career board or feed identified',
  'coverage':'County homepage verified; no current County career route identified; old individual notice excluded. No job payload or feed tested.',
  'source_url':'https://www.co.gray.tx.us/','board_url':'','terms_url':'','terms_status':'terms_not_reviewed_access_authorization_unestablished'},
 '212115':{
  'name':'COUNTY OF GRAYSON','site':'https://www.co.grayson.tx.us/','career':'https://www.co.grayson.tx.us/page/hr.openings',
  'evidence':['https://www.co.grayson.tx.us/','https://www.co.grayson.tx.us/page/hr.openings','https://www.co.grayson.tx.us/page/hr.howtoapply'],
  'authority':'Grayson County Human Resources posts County openings. Review employer parentage per listed department; the County CSCD is a separate judicial employer route and should be excluded.',
  'review':'Official County Available Positions and Applying for Jobs pages identify County hiring routes. Individual listed units require hiring-parentage review; the distinct Grayson County CSCD route is not included in County-wide source coverage.',
  'robots':'404_html','snapshot':'data/public-sector/source-snapshots/tx_county_grayson_county_current_robots_2026-11-05.txt',
  'crawl':'Grayson County robots endpoint returned HTTP 404 HTML; no rules inferred. Terms and automated-access authorization not established.',
  'note':'Official Grayson County Human Resources pages identify an Available Positions board and application instructions. County positions span multiple offices and departments, so attribute any future vacancy to its named hiring authority. CSCD is a separate judicial employer and is excluded from County-wide hiring coverage. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and automated-access authorization remain unestablished. No County career, application, or job page was requested and no vacancy details were retained.',
  'status':'official_county_career_route_mixed_department_parentage_robots_unavailable_terms_unresolved','type':'official_county_career_page_robots_unavailable_parentage_review',
  'employer':'Grayson County government with role-level hiring parentage review; Grayson County CSCD is separate','vendor':'Official County Human Resources Available Positions board and application instructions',
  'coverage':'Official County HR career route identified; per-posting parentage review required; CSCD excluded; robots, terms, and access authorization unresolved. No job payload or feed tested.',
  'source_url':'https://www.co.grayson.tx.us/page/hr.openings','board_url':'https://www.co.grayson.tx.us/page/hr.openings','terms_url':'','terms_status':'terms_not_reviewed_access_authorization_unestablished'},
 '175886':{
  'name':'COUNTY OF GREGG','site':'https://greggcounty.texas.gov/','career':'https://greggcounty.texas.gov/departments/human-resources',
  'evidence':['https://greggcounty.texas.gov/','https://greggcounty.texas.gov/departments/human-resources','https://www.greggcountytxsheriff.org/employment/'],
  'authority':'Gregg County Human Resources supports County employment; the separate Sheriff employment page is a County law-enforcement hiring channel.',
  'review':'Current official .gov HR page links to an online application site for County positions, but the Job Listings destination/provider was not resolved. Sheriff has a separately branded employment route.',
  'robots':'200_allow_all','snapshot':'data/public-sector/source-snapshots/tx_county_gregg_county_current_robots_2026-11-05.txt',
  'crawl':'Gregg County robots HTTP 200 contains User-agent: * with blank Disallow; all paths are allowed by the observed robots rules. This is crawler guidance, not access authorization. Terms for the external application tenant are unknown.',
  'note':'Gregg County’s official current .gov Human Resources page directs applicants to an online Job Listings/application site, but the destination and provider were not identified from the official search-index evidence. The Sheriff’s separately branded career route remains a distinct County law-enforcement hiring channel. County robots.txt returned HTTP 200 with a blank Disallow for the wildcard user agent; this does not establish content reuse or automated-access permission. No career, external application, or job page was requested and no vacancy details were retained.',
  'status':'official_county_hr_career_route_external_board_target_terms_unresolved_access_hold','type':'official_county_hr_route_external_board_target_unresolved',
  'employer':'Gregg County government; Sheriff recruitment is a distinct County hiring channel','vendor':'Official Gregg County HR page links to an online Job Listings/application site; tenant/provider unresolved',
  'coverage':'Official County HR career route verified; external board target/provider terms and access authorization unresolved. No job payload or feed tested.',
  'source_url':'https://greggcounty.texas.gov/departments/human-resources','board_url':'https://greggcounty.texas.gov/departments/human-resources','terms_url':'','terms_status':'external_application_tenant_unidentified_terms_and_access_unresolved'},
 '175887':{
  'name':'COUNTY OF GRIMES','site':'https://grimescountytexas.gov/','career':'https://grimescountytexas.gov/vertical/sites/%7B958238D0-27E6-4F6C-919E-F1D98542C5FD%7D/uploads/Employment_Application.pdf',
  'evidence':['https://grimescountytexas.gov/','https://grimescountytexas.gov/road-department','https://grimescountytexas.gov/vertical/sites/%7B958238D0-27E6-4F6C-919E-F1D98542C5FD%7D/uploads/Employment_Application.pdf'],
  'authority':'Grimes County Human Resources coordinates general County employment; the Sheriff’s Office has a distinct application. Openings are posted by the responsible elected official/department and HR.',
  'review':'Official County pages and policy materials identify an HR application resource, with separate Sheriff application handling. A general County vacancies index was not identified.',
  'robots':'tls_error','snapshot':'data/public-sector/source-snapshots/tx_county_grimes_county_current_robots_2026-11-05.txt',
  'crawl':'Grimes County robots request failed TLS certificate verification before an HTTP response; no rules inferred. Terms and automated-access authorization not established.',
  'note':'Current Grimes County official pages and personnel materials identify a County HR application resource and separate Sheriff application process; County postings are handled by the responsible elected official/department with HR. The application form is a career resource, not evidence of a current vacancy. robots.txt could not be retrieved because TLS certificate verification failed before an HTTP response; no rules or permission are inferred. Terms and automated-access authorization remain unestablished. No County application, career, or job page was requested.',
  'status':'official_county_hr_application_resource_sheriff_separate_robots_tls_error_terms_unresolved','type':'official_county_hr_application_route_access_unverified',
  'employer':'Grimes County government; Sheriff application is separate; posting authority varies by office/department','vendor':'Official County HR application resource; no current vacancies board identified',
  'coverage':'Official County HR application resource identified; separate Sheriff application; no active vacancy inferred; robots, terms, and access authorization unresolved. No job payload or feed tested.',
  'source_url':'https://grimescountytexas.gov/','board_url':'https://grimescountytexas.gov/vertical/sites/%7B958238D0-27E6-4F6C-919E-F1D98542C5FD%7D/uploads/Employment_Application.pdf','terms_url':'','terms_status':'terms_not_reviewed_access_authorization_unestablished'},
}

def read(path):
 with path.open(encoding='utf-8-sig',newline='') as f:
  r=csv.DictReader(f); return list(r.fieldnames or []),list(r)
def write(path,fields,rows):
 tmp=path.with_suffix(path.suffix+'.tmp')
 with tmp.open('w',encoding='utf-8-sig',newline='') as f:
  w=csv.DictWriter(f,fieldnames=fields,lineterminator='\n'); w.writeheader(); w.writerows(rows)
 tmp.replace(path)
def main():
 path=DATA/'public_employer_discovery_queue_2026.csv'; fields,rows=read(path)
 for cid,c in COUNTIES.items():
  found=[r for r in rows if r['census_unit_id'].strip()==cid]
  if len(found)!=1: raise ValueError(f"Expected one row for {c['name']}, got {len(found)}")
  found[0].update({'official_homepage_candidate':c['site'],'homepage_candidate_status':'first_party_county_government_site_confirmed','employer_status':'county_government_identified','hiring_authority_status':c['authority'],'official_careers_url':c['career'],'career_url_status':c['review'],'board_vendor':c['vendor'],'board_tenant':c['board_url'],'board_status':c['status'],'crawl_rules_status':c['crawl'],'terms_status':c['terms_status'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','payload_evidence_status':'no_job_payload_observed','schedule_viability_status':'not_assessed_no_feed_test','discovery_note':c['note']})
 write(path,fields,rows)
 path=DATA/'public_employer_site_verification_ledger.csv'; fields,rows=read(path); by_id={r['census_unit_id'].strip():r for r in rows}
 for cid,c in COUNTIES.items():
  row={k:'' for k in fields}; row.update({'verification_id':f'TX-COUNTY-MCOHORT-{cid}','census_unit_id':cid,'state':'TX','entity_name_as_listed':c['name'],'homepage_url':c['site'],'homepage_evidence_urls':'; '.join(c['evidence']),'homepage_verification_status':'first_party_county_government_site_confirmed','employer_status':'county_government_identified','hiring_authority_status':c['authority'],'official_careers_url':c['career'],'career_reviewed_page_urls':c['career'],'career_verification_status':c['review'],'board_vendor':c['vendor'],'board_tenant':c['board_url'],'board_status':c['status'],'robots_url':c['site'].rstrip('/')+'/robots.txt','robots_http_status':c['robots'],'robots_snapshot':c['snapshot'],'crawl_rules_status':c['crawl'],'terms_url':c['terms_url'],'terms_status':c['terms_status'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','payload_evidence_status':'no_job_payload_observed','schedule_viability_status':'not_assessed_no_feed_test','verified_on_utc_date':DATE,'evidence_note':c['note']}); by_id[cid]=row
 write(path,fields,list(by_id.values()))
 path=DATA/'public_sector_source_registry.csv'; sf,sources=read(path); source_by_id={r['source_id']:r for r in sources}
 path=DATA/'public_sector_board_test_ledger.csv'; tf,tests=read(path); test_by_id={r['test_id']:r for r in tests}
 for offset,(cid,c) in enumerate(COUNTIES.items()):
  sid='tx_'+c['name'][10:].lower().replace(' ','_')+'_county_career_discovery'; tid=f'PSJ-{281+offset:04d}'
  src={k:'' for k in sf}; src.update({'source_id':sid,'scope':'texas_county_government_jobs','source_type':c['type'],'official_source_url':c['source_url'],'source_vintage':'Official search-index evidence and robots-only review 2026-11-05; destination pages not fetched','source_key_or_identifier':f'census-gul-2026:general_purpose_government:{cid}','coverage_and_use':c['coverage'],'official_employer':c['employer'],'official_career_url':c['career'],'vendor_or_tenant':c['vendor'],'fetch_status':'robots_endpoints_only_career_pages_not_requested','parse_status':'search_index_only_robots_reviewed_no_page_or_feed_parse','payload_evidence_status':'no_job_payload_requested_or_retained','crawl_rules_status':c['crawl'],'schedule_viability_status':'not_assessed_no_feed_test','board_verification_status':c['status'],'provenance_or_caveat':c['note']}); source_by_id[sid]=src
  test={k:'' for k in tf}; test.update({'test_id':tid,'test_date':DATE,'source_id':sid,'official_employer':c['employer'],'official_career_url':c['career'],'board_source_or_api_url':c['board_url'] or c['source_url'],'vendor':c['vendor'],'fetch_method':'official search-index review and robots.txt endpoints only; no career or job page requested','fetch_result':'robots_only_no_career_or_job_page_fetched','parse_result':'not_fetched_no_parse','job_payload_evidence':'no job payload requested or retained','crawl_rules_and_terms_review':c['crawl'],'schedule_viability':'not_tested','board_verification_status':c['status'],'limits_or_next_action':'Resolve terms and access authorization before any career-page request or feed assessment; review per-posting hiring parentage before integration.'}); test_by_id[tid]=test
 write(DATA/'public_sector_source_registry.csv',sf,list(source_by_id.values())); write(DATA/'public_sector_board_test_ledger.csv',tf,list(test_by_id.values()))
 print('Recorded Texas M-cohort county site/career review: '+', '.join(c['name'].replace('COUNTY OF ','') for c in COUNTIES.values()))
if __name__=='__main__': main()
